/** Evaluation service: datasets → versions → runs (async, resumable) → results → reports / comparisons. */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { CATALOG, findModel } from "@/catalog";
import { db } from "@/db";
import {
  nxActivity, nxEvalCases, nxEvalDatasetVersions, nxEvalDatasets, nxEvalJudges, nxEvalMetrics, nxEvalResults, nxEvalRuns, nxJobs, nxPromptVersions, nxProviders, nxSpans, nxLogs,
  type MetricScore, type Source,
} from "@/db/schema";
import { DEFAULT_RUBRIC, buildJudgePrompt, parseJudgeReply } from "@/engine/judge";
import { METRICS, METRIC_IDS, PASS_THRESHOLD, judgeMetricIds, mean, metricDef, scoreDeterministic } from "@/engine/metrics";
import { parseDataset, type ParsedCase } from "@/engine/dataset-parse";
import { redactText } from "@/engine/redact";
import { runExecution, workspaceRedactMode, type RunResult } from "@/execution";
import { HttpError } from "@/lib/http";
import { newSpanId } from "./telemetry";

const cond = (project: string, source: Source, t: { project: typeof nxEvalDatasets.project; source: typeof nxEvalDatasets.source }) => and(eq(t.project, project), eq(t.source, source));

/* ───────────────────────── datasets ───────────────────────── */
export async function listDatasets(project: string, source: Source) {
  const d = nxEvalDatasets;
  const items = await db.select({
    id: d.id, name: d.name, description: d.description, updatedAt: d.updatedAt, createdAt: d.createdAt,
    cases: sql<number>`(select count(*)::int from ${nxEvalCases} c where c.dataset_id = nx_eval_datasets.id and c.version_id is null)`,
    versions: sql<number>`(select count(*)::int from ${nxEvalDatasetVersions} v where v.dataset_id = nx_eval_datasets.id)`,
    runs: sql<number>`(select count(*)::int from ${nxEvalRuns} r where r.dataset_id = nx_eval_datasets.id)`,
  }).from(d).where(cond(project, source, d)).orderBy(desc(d.updatedAt));
  return { items };
}

async function ownDataset(project: string, id: string) {
  const [d] = await db.select().from(nxEvalDatasets).where(and(eq(nxEvalDatasets.project, project), eq(nxEvalDatasets.id, id)));
  if (!d) throw new HttpError(404, "Dataset not found.", "not_found");
  return d;
}

function dupe(e: unknown, msg: string): never {
  const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
  if (code === "23505") throw new HttpError(409, msg, "conflict");
  throw e;
}

export async function createDataset(project: string, actor: string, name: string, description?: string) {
  try {
    const [row] = await db.insert(nxEvalDatasets).values({ project, name, description: description ?? null, source: "live" }).returning();
    await db.insert(nxActivity).values({ project, type: "dataset.created", actor, message: `Dataset “${name}” created.`, source: "live" });
    return row;
  } catch (e) { return dupe(e, "A dataset with that name already exists."); }
}

export async function getDataset(project: string, id: string, page = 1, pageSize = 50) {
  const d = await ownDataset(project, id);
  const c = nxEvalCases;
  const [cases, [{ n }], versions] = await Promise.all([
    db.select().from(c).where(and(eq(c.project, project), eq(c.datasetId, id), isNull(c.versionId))).orderBy(asc(c.position), asc(c.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(c).where(and(eq(c.project, project), eq(c.datasetId, id), isNull(c.versionId))),
    db.select().from(nxEvalDatasetVersions).where(and(eq(nxEvalDatasetVersions.project, project), eq(nxEvalDatasetVersions.datasetId, id))).orderBy(desc(nxEvalDatasetVersions.version)),
  ]);
  return { dataset: d, cases, total: n, page, pageSize, versions };
}

export async function deleteDataset(project: string, actor: string, id: string) {
  const d = await ownDataset(project, id);
  await db.delete(nxEvalDatasets).where(and(eq(nxEvalDatasets.project, project), eq(nxEvalDatasets.id, id)));
  await db.insert(nxActivity).values({ project, type: "dataset.deleted", actor, message: `Dataset “${d.name}” deleted (with its versions and runs).`, source: "live" });
  return { deleted: true };
}

const MAX_HEAD_CASES = 5000;
export async function addCases(project: string, datasetId: string, cases: ParsedCase[]) {
  await ownDataset(project, datasetId);
  return db.transaction(async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(nxEvalCases).where(and(eq(nxEvalCases.project, project), eq(nxEvalCases.datasetId, datasetId), isNull(nxEvalCases.versionId)));
    if (n + cases.length > MAX_HEAD_CASES) throw new HttpError(400, `A dataset can hold at most ${MAX_HEAD_CASES} cases.`, "too_many_cases");
    if (cases.length) await tx.insert(nxEvalCases).values(cases.map((c, i) => ({ project, datasetId, position: n + i, ...c, source: "live" as const })));
    await tx.update(nxEvalDatasets).set({ updatedAt: new Date() }).where(eq(nxEvalDatasets.id, datasetId));
    return { inserted: cases.length, total: n + cases.length };
  });
}

export async function importCases(project: string, datasetId: string, format: "csv" | "jsonl" | "json", text: string) {
  const r = parseDataset(format, text);
  if (r.errors.length && !r.cases.length) throw Object.assign(new HttpError(400, "Import failed validation.", "invalid_dataset"), { details: r.errors });
  const out = await addCases(project, datasetId, r.cases);
  return { ...out, skipped: r.errors.length, errors: r.errors };
}

export async function updateCase(project: string, caseId: string, patch: Partial<ParsedCase>) {
  const [row] = await db.update(nxEvalCases).set(patch).where(and(eq(nxEvalCases.project, project), eq(nxEvalCases.id, caseId), isNull(nxEvalCases.versionId))).returning();
  if (!row) throw new HttpError(404, "Case not found (only the editable head can be changed).", "not_found");
  await db.update(nxEvalDatasets).set({ updatedAt: new Date() }).where(eq(nxEvalDatasets.id, row.datasetId));
  return row;
}

export async function deleteCase(project: string, caseId: string) {
  const r = await db.delete(nxEvalCases).where(and(eq(nxEvalCases.project, project), eq(nxEvalCases.id, caseId), isNull(nxEvalCases.versionId))).returning({ datasetId: nxEvalCases.datasetId });
  if (!r.length) throw new HttpError(404, "Case not found.", "not_found");
  await db.update(nxEvalDatasets).set({ updatedAt: new Date() }).where(eq(nxEvalDatasets.id, r[0].datasetId));
  return { deleted: true };
}

/** Freezes the current head into an immutable version (idempotent: unchanged content reuses the latest version). */
export async function snapshotVersion(project: string, datasetId: string) {
  await ownDataset(project, datasetId);
  return db.transaction(async (tx) => {
    const head = await tx.select().from(nxEvalCases).where(and(eq(nxEvalCases.project, project), eq(nxEvalCases.datasetId, datasetId), isNull(nxEvalCases.versionId))).orderBy(asc(nxEvalCases.position), asc(nxEvalCases.createdAt));
    if (!head.length) throw new HttpError(400, "The dataset has no cases. Add or import cases first.", "empty_dataset");
    const hash = createHash("sha256").update(JSON.stringify(head.map((c) => [c.input, c.expectedOutput, c.referenceContext, c.criteria, c.tags, c.metadata]))).digest("hex");
    const [latest] = await tx.select().from(nxEvalDatasetVersions).where(eq(nxEvalDatasetVersions.datasetId, datasetId)).orderBy(desc(nxEvalDatasetVersions.version)).limit(1);
    if (latest?.contentHash === hash) return latest;
    const [v] = await tx.insert(nxEvalDatasetVersions).values({ project, datasetId, version: (latest?.version ?? 0) + 1, contentHash: hash, caseCount: head.length, source: "live" }).returning();
    for (let i = 0; i < head.length; i += 500) {
      await tx.insert(nxEvalCases).values(head.slice(i, i + 500).map((c, j) => ({ project, datasetId, versionId: v.id, position: i + j, input: c.input, expectedOutput: c.expectedOutput, referenceContext: c.referenceContext, criteria: c.criteria, tags: c.tags, metadata: c.metadata, source: "live" as const })));
    }
    await tx.update(nxEvalDatasets).set({ headHash: hash }).where(eq(nxEvalDatasets.id, datasetId));
    return v;
  });
}

/* ───────────────────────── judges ───────────────────────── */
export async function listJudges(project: string, source: Source) {
  return { items: await db.select().from(nxEvalJudges).where(and(eq(nxEvalJudges.project, project), eq(nxEvalJudges.source, source))).orderBy(nxEvalJudges.name), defaultRubric: DEFAULT_RUBRIC };
}
export async function createJudge(project: string, input: { name: string; provider: string; model: string; rubric?: string }) {
  if (!findModel(input.provider, input.model)) throw new HttpError(400, "Unknown evaluator model.", "invalid_model");
  try {
    const [row] = await db.insert(nxEvalJudges).values({ project, name: input.name, provider: input.provider, model: input.model, rubric: input.rubric?.trim() || DEFAULT_RUBRIC, source: "live" }).returning();
    return row;
  } catch (e) { return dupe(e, "A judge with that name already exists."); }
}
export async function deleteJudge(project: string, id: string) {
  const r = await db.delete(nxEvalJudges).where(and(eq(nxEvalJudges.project, project), eq(nxEvalJudges.id, id))).returning({ id: nxEvalJudges.id });
  if (!r.length) throw new HttpError(404, "Judge not found.", "not_found");
  return { deleted: true };
}

type Judge = typeof nxEvalJudges.$inferSelect;
interface CaseLike { input: string; expectedOutput: string | null; referenceContext: string | null; criteria: string | null }

/** One judge call scores all requested judge metrics. Malformed replies get one repair attempt, then null scores (never invented). */
export async function judgeResponse(project: string, judge: Judge, metrics: string[], c: CaseLike, output: string, ctx: { runId?: string } = {}): Promise<{ scores: Record<string, MetricScore>; executionId: string | null; error: string | null }> {
  const method = (m: string) => `${metricDef(m)?.method ?? m} Evaluator: ${judge.provider}/${judge.model}.`;
  const prompt = buildJudgePrompt({ rubric: judge.rubric, metrics, input: c.input, output, expected: c.expectedOutput, context: c.referenceContext, criteria: c.criteria });
  let lastErr = "";
  let execId: string | null = null;
  let p = prompt;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await runExecution(project, { prompt: p, provider: judge.provider, model: judge.model, strictPin: true, origin: "judge", appName: "nexus:judge", temperature: 0, maxTokens: 700, metadata: { judgeId: judge.id, ...ctx } });
    execId = r.id;
    if (r.status !== "success" || !r.response) { lastErr = `Judge call failed: ${r.error}`; break; }
    const parsed = parseJudgeReply(r.response, metrics);
    if (parsed.ok) {
      const scores: Record<string, MetricScore> = {};
      for (const m of metrics) { const x = parsed.data.metrics[m]; scores[m] = { score: x.score, method: method(m), reasoning: x.reasoning, failureCategories: x.failure_categories }; }
      return { scores, executionId: execId, error: null };
    }
    lastErr = parsed.error;
    p = `${prompt}\n\nYour previous reply was rejected: ${parsed.error}. Reply again with ONLY the JSON object.`;
  }
  const scores: Record<string, MetricScore> = {};
  for (const m of metrics) scores[m] = { score: null, method: method(m), reasoning: `Judge unavailable: ${lastErr}`, failureCategories: ["judge_error"] };
  return { scores, executionId: execId, error: lastErr };
}

/** Used by the router's optional quality retry: relevance score from the workspace's first configured judge, else null. */
export async function judgeQuality(project: string, prompt: string, response: string): Promise<number | null> {
  const [j] = await db.select().from(nxEvalJudges).where(and(eq(nxEvalJudges.project, project), eq(nxEvalJudges.source, "live"))).orderBy(asc(nxEvalJudges.createdAt)).limit(1);
  if (!j) return null;
  const r = await judgeResponse(project, j, ["relevance"], { input: prompt, expectedOutput: null, referenceContext: null, criteria: null }, response);
  return r.scores.relevance?.score ?? null;
}

/* ───────────────────────── runs ───────────────────────── */
export interface RunInputSpec { name: string; datasetId: string; provider: string; model: string; judgeId?: string | null; metrics: string[]; promptVersionId?: string | null; systemPrompt?: string | null; concurrency?: number; maxRetries?: number; temperature?: number }

export async function createRun(project: string, actor: string, i: RunInputSpec) {
  if (!findModel(i.provider, i.model)) throw new HttpError(400, "Unknown target model.", "invalid_model");
  const [conn] = await db.select({ id: nxProviders.id }).from(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.provider, i.provider), eq(nxProviders.status, "connected")));
  if (!conn) throw new HttpError(409, `Provider “${i.provider}” is not connected. Add its API key under Models → Provider connections.`, "no_provider");
  const bad = i.metrics.filter((m) => !METRIC_IDS.includes(m));
  if (bad.length || !i.metrics.length) throw new HttpError(400, `Choose at least one valid metric. Unknown: ${bad.join(", ") || "none selected"}.`, "invalid_metrics");
  const needsJudge = i.metrics.some((m) => judgeMetricIds().includes(m));
  let judge: Judge | undefined;
  if (needsJudge) {
    if (!i.judgeId) throw new HttpError(400, "LLM-judged metrics require an evaluator (judge). Create one first.", "judge_required");
    [judge] = await db.select().from(nxEvalJudges).where(and(eq(nxEvalJudges.project, project), eq(nxEvalJudges.id, i.judgeId)));
    if (!judge) throw new HttpError(404, "Judge not found.", "not_found");
    const [jc] = await db.select({ id: nxProviders.id }).from(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.provider, judge.provider), eq(nxProviders.status, "connected")));
    if (!jc) throw new HttpError(409, `The judge's provider “${judge.provider}” is not connected.`, "no_provider");
  }
  if (i.promptVersionId) {
    const [pv] = await db.select({ id: nxPromptVersions.id }).from(nxPromptVersions).where(and(eq(nxPromptVersions.project, project), eq(nxPromptVersions.id, i.promptVersionId)));
    if (!pv) throw new HttpError(404, "Prompt version not found.", "not_found");
  }
  const version = await snapshotVersion(project, i.datasetId);
  const run = await db.transaction(async (tx) => {
    const [r] = await tx.insert(nxEvalRuns).values({
      project, name: i.name, datasetId: i.datasetId, datasetVersionId: version.id, targetProvider: i.provider, targetModel: i.model, promptVersionId: i.promptVersionId ?? null,
      systemPrompt: i.systemPrompt ?? null, judgeId: needsJudge ? i.judgeId! : null, metrics: i.metrics,
      config: { concurrency: Math.min(Math.max(i.concurrency ?? 2, 1), 5), maxRetries: Math.min(Math.max(i.maxRetries ?? 1, 0), 3), temperature: i.temperature ?? 0 },
      total: version.caseCount, status: "queued", source: "live",
    }).returning();
    await tx.insert(nxJobs).values({ project, kind: "eval_run", payload: { runId: r.id } });
    await tx.insert(nxActivity).values({ project, type: "evaluation.started", actor, message: `Evaluation “${i.name}” queued: ${version.caseCount} cases on ${i.model}.`, metadata: { runId: r.id }, source: "live" });
    return r;
  });
  return run;
}

export async function cancelRun(project: string, id: string) {
  const r = await db.update(nxEvalRuns).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(nxEvalRuns.project, project), eq(nxEvalRuns.id, id), sql`${nxEvalRuns.status} in ('queued','running')`)).returning({ id: nxEvalRuns.id });
  if (!r.length) throw new HttpError(409, "Run is not active.", "conflict");
  return { cancelled: true };
}

const RETRYABLE = new Set(["rate_limit", "timeout", "server", "network", "malformed"]);

function renderTemplate(t: string, vars: Record<string, unknown>) {
  return t.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, k) => (vars[k] == null ? "" : String(vars[k])));
}

async function processCase(run: typeof nxEvalRuns.$inferSelect, c: typeof nxEvalCases.$inferSelect, judge: Judge | null, template: string | null, redact: Awaited<ReturnType<typeof workspaceRedactMode>>) {
  const project = run.project;
  const vars = { ...(c.metadata ?? {}), input: c.input, context: c.referenceContext ?? "" };
  let prompt = template ? renderTemplate(template, vars) : c.input;
  if (!template && c.referenceContext && run.metrics.some((m) => ["groundedness", "faithfulness", "context_recall"].includes(m))) prompt = `Use the context to answer.\n\nContext:\n${c.referenceContext}\n\nQuestion: ${c.input}`;
  if (run.metrics.includes("tool_selection") && Array.isArray(c.metadata?.tools)) {
    prompt += `\n\nAvailable tools (JSON): ${JSON.stringify(c.metadata.tools)}\nReply ONLY with JSON: {"tool_calls":[{"name":"<tool>","arguments":{}}]}. Use an empty list if no tool is needed.`;
  }
  let r: RunResult | null = null;
  let attempts = 0;
  for (let a = 0; a <= run.config.maxRetries; a++) {
    attempts++;
    r = await runExecution(project, { prompt, system: run.systemPrompt ?? undefined, provider: run.targetProvider, model: run.targetModel, strictPin: true, origin: "evaluation", appName: `eval:${run.name}`, temperature: run.config.temperature, promptVersionId: run.promptVersionId, metadata: { runId: run.id, caseId: c.id } });
    if (r.status === "success" || !RETRYABLE.has(r.errorCode ?? "")) break;
  }
  const res = r!;
  const scores: Record<string, MetricScore> = {};
  let judgeExec: string | null = null;
  if (res.status === "success" && res.response != null) {
    for (const m of run.metrics) {
      const d = scoreDeterministic(m, res.response, c);
      if (d) scores[m] = { score: d.score, method: d.method, reasoning: d.reasoning };
      else if (metricDef(m)?.kind === "deterministic") scores[m] = { score: null, method: metricDef(m)!.method, reasoning: "Skipped: this case lacks the required field." };
    }
    const jm = run.metrics.filter((m) => metricDef(m)?.kind === "judge" && !(m === "faithfulness" && !c.referenceContext));
    if (jm.length && judge) { const j = await judgeResponse(project, judge, jm, c, res.response, { runId: run.id }); Object.assign(scores, j.scores); judgeExec = j.executionId; }
    for (const m of run.metrics) if (metricDef(m)?.kind === "judge" && !scores[m]) scores[m] = { score: null, method: metricDef(m)!.method, reasoning: "Skipped: this case lacks the required field." };
  }
  const nums = Object.values(scores).map((s) => s.score).filter((s): s is number => s != null);
  const overall = mean(nums);
  const status = res.status !== "success" ? "error" : overall != null && overall < PASS_THRESHOLD ? "failed" : "passed";
  await db.insert(nxEvalResults).values({
    project, runId: run.id, caseId: c.id, executionId: res.id, status, output: res.response ? redactText(res.response, redact, 4000) : null, scores, overallScore: overall,
    latencyMs: res.latencyMs, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, costUsd: res.costUsd == null ? null : res.costUsd.toFixed(8), costKind: res.costKind, error: res.error, attempts, source: "live",
  }).onConflictDoNothing();
  // Attach the evaluation outcome to the execution's trace.
  await db.insert(nxSpans).values({ project, traceId: res.traceId, spanId: newSpanId(), parentSpanId: null, executionId: res.id, name: "evaluation", kind: "internal", status: status === "passed" ? "ok" : "error", startedAt: new Date(), durationMs: 0, attributes: { runId: run.id, caseId: c.id, overall, status, judgeExecutionId: judgeExec }, source: "live" }).onConflictDoNothing();
  await db.insert(nxLogs).values({ project, level: status === "error" ? "error" : "info", event: "evaluation", message: `Case ${status}${overall != null ? ` (score ${overall.toFixed(2)})` : ""} in run “${run.name}”.`, executionId: res.id, traceId: res.traceId, provider: run.targetProvider, model: run.targetModel, attributes: { runId: run.id, caseId: c.id, scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, v.score])) }, source: "live" });
  await db.update(nxEvalRuns).set({ completed: sql`${nxEvalRuns.completed} + 1`, failed: status === "error" ? sql`${nxEvalRuns.failed} + 1` : nxEvalRuns.failed, heartbeatAt: new Date() }).where(eq(nxEvalRuns.id, run.id));
}

export async function processRun(runId: string) {
  const [claimed] = await db.update(nxEvalRuns).set({ status: "running", startedAt: sql`coalesce(${nxEvalRuns.startedAt}, now())`, heartbeatAt: new Date() })
    .where(and(eq(nxEvalRuns.id, runId), sql`(${nxEvalRuns.status} = 'queued' or (${nxEvalRuns.status} = 'running' and (${nxEvalRuns.heartbeatAt} is null or ${nxEvalRuns.heartbeatAt} < now() - interval '90 seconds')))`)).returning();
  if (!claimed) return;
  const run = claimed;
  try {
    const [judge] = run.judgeId ? await db.select().from(nxEvalJudges).where(eq(nxEvalJudges.id, run.judgeId)) : [null];
    const [pv] = run.promptVersionId ? await db.select({ t: nxPromptVersions.template }).from(nxPromptVersions).where(eq(nxPromptVersions.id, run.promptVersionId)) : [null];
    const redact = await workspaceRedactMode(run.project);
    const cases = await db.select().from(nxEvalCases).where(and(eq(nxEvalCases.project, run.project), eq(nxEvalCases.versionId, run.datasetVersionId))).orderBy(asc(nxEvalCases.position));
    const done = new Set((await db.select({ c: nxEvalResults.caseId }).from(nxEvalResults).where(eq(nxEvalResults.runId, run.id))).map((r) => r.c)); // resume support
    const todo = cases.filter((c) => !done.has(c.id));
    let cursor = 0;
    let cancelled = false;
    const worker = async () => {
      while (cursor < todo.length && !cancelled) {
        const c = todo[cursor++];
        const [cur] = await db.select({ s: nxEvalRuns.status }).from(nxEvalRuns).where(eq(nxEvalRuns.id, run.id));
        if (cur?.s === "cancelled") { cancelled = true; return; }
        try { await processCase(run, c, judge ?? null, pv?.t ?? null, redact); }
        catch (e) {
          console.error("[eval] case failed unexpectedly", (e as Error).message);
          await db.insert(nxEvalResults).values({ project: run.project, runId: run.id, caseId: c.id, status: "error", scores: {}, error: `Internal error: ${(e as Error).message}`.slice(0, 400), source: "live" }).onConflictDoNothing();
          await db.update(nxEvalRuns).set({ completed: sql`${nxEvalRuns.completed} + 1`, failed: sql`${nxEvalRuns.failed} + 1`, heartbeatAt: new Date() }).where(eq(nxEvalRuns.id, run.id));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(run.config.concurrency, Math.max(todo.length, 1)) }, worker));
    if (cancelled) return;
    await finalizeRun(run.id);
  } catch (e) {
    await db.update(nxEvalRuns).set({ status: "failed", error: (e as Error).message.slice(0, 400), finishedAt: new Date() }).where(eq(nxEvalRuns.id, run.id));
    throw e;
  }
}

export async function finalizeRun(runId: string) {
  const [run] = await db.select().from(nxEvalRuns).where(eq(nxEvalRuns.id, runId));
  const results = await db.select().from(nxEvalResults).where(eq(nxEvalResults.runId, runId));
  const perMetric = new Map<string, { vals: number[]; method: string }>();
  for (const r of results) for (const [m, s] of Object.entries(r.scores)) { const e = perMetric.get(m) ?? { vals: [], method: s.method }; if (s.score != null) e.vals.push(s.score); perMetric.set(m, e); }
  const ok = results.filter((r) => r.status !== "error");
  const lat = ok.map((r) => r.latencyMs).filter((x): x is number => x != null).sort((a, b) => a - b);
  const known = results.filter((r) => r.costUsd != null);
  const cats: Record<string, number> = {};
  for (const r of results) for (const s of Object.values(r.scores)) for (const c of s.failureCategories ?? []) cats[c] = (cats[c] ?? 0) + 1;
  const overall = mean(results.map((r) => r.overallScore).filter((x): x is number => x != null));
  const summary = {
    overall, passRate: ok.length ? ok.filter((r) => r.status === "passed").length / results.length : null, errors: results.length - ok.length, cases: results.length,
    avgLatencyMs: mean(lat), p95LatencyMs: lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : null,
    inputTokens: results.reduce((a, r) => a + (r.inputTokens ?? 0), 0), outputTokens: results.reduce((a, r) => a + (r.outputTokens ?? 0), 0),
    costUsd: known.length ? known.reduce((a, r) => a + Number(r.costUsd), 0) : null, costKnownCases: known.length, costNote: known.length === results.length ? "All cases priced from verified pricing." : "Cost covers only cases with verified pricing; others are unknown.",
    failureCategories: cats,
  };
  const status = results.length && ok.length === 0 ? "failed" : results.length < run.total || ok.length < results.length ? "partial" : "completed";
  await db.transaction(async (tx) => {
    await tx.delete(nxEvalMetrics).where(eq(nxEvalMetrics.runId, runId));
    const rows = [...perMetric].map(([metric, v]) => ({ project: run.project, runId, metric, method: v.method, avgScore: mean(v.vals), minScore: v.vals.length ? Math.min(...v.vals) : null, maxScore: v.vals.length ? Math.max(...v.vals) : null, samples: v.vals.length, source: run.source }));
    if (rows.length) await tx.insert(nxEvalMetrics).values(rows);
    await tx.update(nxEvalRuns).set({ status, summary, finishedAt: new Date(), heartbeatAt: new Date() }).where(eq(nxEvalRuns.id, runId));
    await tx.insert(nxActivity).values({ project: run.project, type: "evaluation.finished", actor: "evaluator", message: `Evaluation “${run.name}” ${status}: ${results.length}/${run.total} cases${overall != null ? `, overall ${(overall * 100).toFixed(0)}%` : ""}.`, metadata: { runId }, source: run.source });
  });
}

/** Claims and processes queued (or abandoned) jobs. Safe to call from any process; SKIP LOCKED prevents double work. */
export async function drainJobs(max = 3) {
  for (let n = 0; n < max; n++) {
    const res = await db.execute<{ id: string; payload: { runId: string }; attempts: number; max_attempts: number }>(sql`
      update nx_jobs set status = 'running', locked_at = now(), attempts = attempts + 1
      where id = (select id from nx_jobs where attempts < max_attempts and ((status = 'queued' and run_at <= now()) or (status = 'running' and locked_at < now() - interval '3 minutes')) order by run_at for update skip locked limit 1)
      returning id, payload, attempts, max_attempts`);
    const job = res.rows[0];
    if (!job) return;
    try {
      await processRun(job.payload.runId);
      await db.update(nxJobs).set({ status: "done", lockedAt: null }).where(eq(nxJobs.id, job.id));
    } catch (e) {
      console.error("[jobs] eval_run failed", (e as Error).message);
      await db.update(nxJobs).set({ status: job.attempts >= job.max_attempts ? "failed" : "queued", lastError: (e as Error).message.slice(0, 400), lockedAt: null, runAt: new Date(Date.now() + 5000) }).where(eq(nxJobs.id, job.id));
    }
  }
}

/* ───────────────────────── reads: runs, reports, comparison ───────────────────────── */
export async function listRuns(project: string, source: Source) {
  const r = nxEvalRuns;
  const items = await db.select({ id: r.id, name: r.name, status: r.status, targetProvider: r.targetProvider, targetModel: r.targetModel, metrics: r.metrics, total: r.total, completed: r.completed, failed: r.failed, summary: r.summary, datasetId: r.datasetId, datasetVersionId: r.datasetVersionId, datasetName: nxEvalDatasets.name, createdAt: r.createdAt, finishedAt: r.finishedAt })
    .from(r).innerJoin(nxEvalDatasets, eq(nxEvalDatasets.id, r.datasetId)).where(and(eq(r.project, project), eq(r.source, source))).orderBy(desc(r.createdAt)).limit(100);
  return { items };
}

export function recommendations(run: { summary: Record<string, unknown> | null; status: string }, metrics: { metric: string; avgScore: number | null }[]) {
  const out: string[] = [];
  const s = run.summary as { overall?: number | null; errors?: number; cases?: number; costKnownCases?: number; failureCategories?: Record<string, number> } | null;
  if (!s) return ["The run has not produced a summary yet."];
  if (s.errors && s.cases && s.errors / s.cases > 0.1) out.push(`${s.errors} of ${s.cases} cases errored at the provider level. Check provider health and rate limits before trusting these scores.`);
  for (const m of metrics) if (m.avgScore != null && m.avgScore < 0.6) out.push(`“${metricDef(m.metric)?.label ?? m.metric}” averages ${(m.avgScore * 100).toFixed(0)}%. Review the failed cases for this metric${metricDef(m.metric)?.kind === "judge" ? " and read the evaluator reasoning (judge scores are subjective)" : ""}.`);
  const top = Object.entries(s.failureCategories ?? {}).sort((a, b) => b[1] - a[1])[0];
  if (top) out.push(`Most common evaluator failure category: “${top[0]}” (${top[1]}). Consider a prompt change targeting it, then compare runs in Experiments.`);
  if (s.costKnownCases === 0) out.push("No cost is shown because this model has no verified pricing. Add a verified price under Models → Pricing.");
  if (!out.length) out.push("No issues detected by the automated checks. Judge-based scores are indicative, not verified truth — spot-check some cases manually.");
  return out;
}

export async function getRun(project: string, id: string, opts: { page?: number; pageSize?: number; status?: string } = {}) {
  const [run] = await db.select().from(nxEvalRuns).where(and(eq(nxEvalRuns.project, project), eq(nxEvalRuns.id, id)));
  if (!run) throw new HttpError(404, "Evaluation run not found.", "not_found");
  const page = opts.page ?? 1, pageSize = Math.min(opts.pageSize ?? 25, 100);
  const filter = and(eq(nxEvalResults.project, project), eq(nxEvalResults.runId, id), opts.status ? eq(nxEvalResults.status, opts.status) : undefined);
  const [metrics, results, [{ n }], [judge], [ds]] = await Promise.all([
    db.select().from(nxEvalMetrics).where(and(eq(nxEvalMetrics.project, project), eq(nxEvalMetrics.runId, id))),
    db.select({ r: nxEvalResults, input: nxEvalCases.input, expected: nxEvalCases.expectedOutput, tags: nxEvalCases.tags })
      .from(nxEvalResults).innerJoin(nxEvalCases, eq(nxEvalCases.id, nxEvalResults.caseId)).where(filter).orderBy(asc(nxEvalResults.overallScore), desc(nxEvalResults.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(nxEvalResults).where(filter),
    run.judgeId ? db.select().from(nxEvalJudges).where(eq(nxEvalJudges.id, run.judgeId)) : Promise.resolve([null]),
    db.select({ name: nxEvalDatasets.name }).from(nxEvalDatasets).where(eq(nxEvalDatasets.id, run.datasetId)),
  ]);
  const [ver] = await db.select({ version: nxEvalDatasetVersions.version }).from(nxEvalDatasetVersions).where(eq(nxEvalDatasetVersions.id, run.datasetVersionId));
  return {
    run, datasetName: ds?.name, datasetVersion: ver?.version, metrics: metrics.map((m) => ({ ...m, def: metricDef(m.metric) ?? null })),
    judge: judge ? { name: judge.name, provider: judge.provider, model: judge.model, rubric: judge.rubric, disclaimer: "LLM-judge scores are model opinions guided by the rubric. They are not verified ground truth and can be biased or inconsistent." } : null,
    results: results.map((x) => ({ ...x.r, input: x.input, expected: x.expected, tags: x.tags })), total: n, page, pageSize,
    recommendations: recommendations(run, metrics),
  };
}

export async function compareRuns(project: string, aId: string, bId: string) {
  const [A, B] = await Promise.all([getRun(project, aId, { pageSize: 1 }), getRun(project, bId, { pageSize: 1 })]);
  if (A.run.datasetVersionId !== B.run.datasetVersionId) throw new HttpError(400, "Fair comparison requires both runs to use the same dataset version.", "dataset_mismatch");
  const [ra, rb] = await Promise.all([aId, bId].map((id) => db.select().from(nxEvalResults).where(and(eq(nxEvalResults.project, project), eq(nxEvalResults.runId, id)))));
  const shared = A.metrics.map((m) => m.metric).filter((m) => B.metrics.some((x) => x.metric === m));
  const metrics = shared.map((m) => { const a = A.metrics.find((x) => x.metric === m)!.avgScore, b = B.metrics.find((x) => x.metric === m)!.avgScore; return { metric: m, label: metricDef(m)?.label ?? m, a, b, delta: a != null && b != null ? b - a : null }; });
  const bm = new Map(rb.map((r) => [r.caseId, r]));
  const caseRows = await db.select({ id: nxEvalCases.id, input: nxEvalCases.input }).from(nxEvalCases).where(and(eq(nxEvalCases.project, project), eq(nxEvalCases.versionId, A.run.datasetVersionId)));
  const text = new Map(caseRows.map((c) => [c.id, c.input]));
  const diffs = ra.map((a) => ({ a, b: bm.get(a.caseId) })).filter((x) => x.b).map(({ a, b }) => ({ caseId: a.caseId, input: text.get(a.caseId) ?? "", a: a.overallScore, b: b!.overallScore, delta: a.overallScore != null && b!.overallScore != null ? b!.overallScore - a.overallScore : null, aStatus: a.status, bStatus: b!.status }));
  const sa = A.run.summary as Record<string, number | null> | null, sb = B.run.summary as Record<string, number | null> | null;
  const d = (x?: number | null, y?: number | null) => (x != null && y != null ? y - x : null);
  return {
    a: { id: A.run.id, name: A.run.name, model: A.run.targetModel, provider: A.run.targetProvider, promptVersionId: A.run.promptVersionId, summary: sa },
    b: { id: B.run.id, name: B.run.name, model: B.run.targetModel, provider: B.run.targetProvider, promptVersionId: B.run.promptVersionId, summary: sb },
    sameJudge: A.run.judgeId === B.run.judgeId, notes: A.run.judgeId !== B.run.judgeId ? ["The two runs used different evaluators; judge-based metrics are not strictly comparable."] : [],
    overall: { a: sa?.overall ?? null, b: sb?.overall ?? null, delta: d(sa?.overall, sb?.overall) },
    latency: { a: sa?.avgLatencyMs ?? null, b: sb?.avgLatencyMs ?? null, delta: d(sa?.avgLatencyMs, sb?.avgLatencyMs) },
    cost: { a: sa?.costUsd ?? null, b: sb?.costUsd ?? null, delta: d(sa?.costUsd, sb?.costUsd) },
    metrics,
    regressions: diffs.filter((x) => x.delta != null && x.delta <= -0.1).sort((x, y) => x.delta! - y.delta!).slice(0, 20),
    improvements: diffs.filter((x) => x.delta != null && x.delta >= 0.1).sort((x, y) => y.delta! - x.delta!).slice(0, 20),
    failedInB: diffs.filter((x) => x.bStatus !== "passed").slice(0, 20),
    pairedCases: diffs.length,
  };
}

export async function runCsv(project: string, id: string) {
  const d = await getRun(project, id, { pageSize: 100 });
  const rows = await db.select({ r: nxEvalResults, input: nxEvalCases.input, expected: nxEvalCases.expectedOutput }).from(nxEvalResults).innerJoin(nxEvalCases, eq(nxEvalCases.id, nxEvalResults.caseId)).where(and(eq(nxEvalResults.project, project), eq(nxEvalResults.runId, id)));
  const metricIds = d.run.metrics;
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["case_id", "status", "overall", ...metricIds, "latency_ms", "cost_usd", "cost_kind", "input", "expected", "output", "error"];
  return [head.join(","), ...rows.map(({ r, input, expected }) => [r.caseId, r.status, r.overallScore, ...metricIds.map((m) => r.scores[m]?.score ?? ""), r.latencyMs, r.costUsd, r.costKind, input, expected, r.output, r.error].map(esc).join(","))].join("\n");
}

export { METRICS, CATALOG };
