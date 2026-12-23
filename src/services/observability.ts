/** Observability service. Every number here is aggregated from nx_* rows in SQL; nothing is simulated. */
import { and, desc, asc, eq, gte, lte, sql, ilike, or, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  nxActivity, nxAlertRules, nxAlerts, nxEvalResults, nxEvalRuns, nxExecutionAttempts, nxExecutions, nxLogs, nxPromptVersions, nxPrompts, nxProviderHealth, nxProviders, nxRoutingDecisions, nxSpans, nxWorkspaces, type Source,
} from "@/db/schema";
import { HttpError } from "@/lib/http";

const e = nxExecutions;
export const RANGES: Record<string, { ms: number; bucketSec: number }> = {
  "1h": { ms: 3_600_000, bucketSec: 300 }, "24h": { ms: 86_400_000, bucketSec: 3600 }, "7d": { ms: 7 * 86_400_000, bucketSec: 6 * 3600 }, "30d": { ms: 30 * 86_400_000, bucketSec: 86_400 },
};
export function parseRange(r: string | null | undefined) {
  const key = r && RANGES[r] ? r : "7d";
  return { key, since: new Date(Date.now() - RANGES[key].ms), ...RANGES[key] };
}
const ok = sql`${e.status} = 'success'`;
const pctl = (p: number) => sql<number | null>`(percentile_cont(${p}) within group (order by ${e.latencyMs}) filter (where ${ok}))::float`;
const scope = (project: string, source: Source, since?: Date, until?: Date) => and(eq(e.project, project), eq(e.source, source), since ? gte(e.createdAt, since) : undefined, until ? lte(e.createdAt, until) : undefined);

export async function metricsSummary(project: string, source: Source, rangeKey?: string | null) {
  const r = parseRange(rangeKey);
  const w = scope(project, source, r.since);
  const bucket = sql<string>`to_char(to_timestamp(floor(extract(epoch from ${e.createdAt}) / ${sql.raw(String(r.bucketSec))}) * ${sql.raw(String(r.bucketSec))}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
  const [[t], series, byProvider, byModel, errors] = await Promise.all([
    db.select({
      total: sql<number>`count(*)::int`, success: sql<number>`(count(*) filter (where ${ok}))::int`, avg: sql<number | null>`(avg(${e.latencyMs}) filter (where ${ok}))::float`,
      p50: pctl(0.5), p95: pctl(0.95), p99: pctl(0.99), ttft: sql<number | null>`(avg(${e.ttftMs}))::float`,
      inTok: sql<number>`coalesce(sum(${e.inputTokens}),0)::bigint::float`, outTok: sql<number>`coalesce(sum(${e.outputTokens}),0)::bigint::float`,
      cost: sql<number | null>`sum(${e.costUsd})::float`, costKnown: sql<number>`(count(*) filter (where ${e.costUsd} is not null))::int`,
      retries: sql<number>`coalesce(sum(${e.retryCount}),0)::int`, fallbacks: sql<number>`(count(*) filter (where ${e.fallbackUsed}))::int`,
    }).from(e).where(w),
    db.select({ t: bucket, n: sql<number>`count(*)::int`, failed: sql<number>`(count(*) filter (where not ${ok}))::int`, tokens: sql<number>`(coalesce(sum(${e.inputTokens}),0)+coalesce(sum(${e.outputTokens}),0))::bigint::float`, avgLatency: sql<number | null>`(avg(${e.latencyMs}) filter (where ${ok}))::float`, cost: sql<number | null>`sum(${e.costUsd})::float` }).from(e).where(w).groupBy(bucket).orderBy(bucket),
    db.select({ provider: e.provider, n: sql<number>`count(*)::int`, failed: sql<number>`(count(*) filter (where not ${ok}))::int`, avgLatency: sql<number | null>`(avg(${e.latencyMs}) filter (where ${ok}))::float`, tokens: sql<number>`(coalesce(sum(${e.inputTokens}),0)+coalesce(sum(${e.outputTokens}),0))::bigint::float`, cost: sql<number | null>`sum(${e.costUsd})::float` }).from(e).where(w).groupBy(e.provider).orderBy(desc(sql`count(*)`)),
    db.select({ provider: e.provider, model: e.model, n: sql<number>`count(*)::int`, failed: sql<number>`(count(*) filter (where not ${ok}))::int`, avgLatency: sql<number | null>`(avg(${e.latencyMs}) filter (where ${ok}))::float`, p95: pctl(0.95), tokens: sql<number>`(coalesce(sum(${e.inputTokens}),0)+coalesce(sum(${e.outputTokens}),0))::bigint::float`, cost: sql<number | null>`sum(${e.costUsd})::float`, costKnown: sql<number>`(count(*) filter (where ${e.costUsd} is not null))::int` }).from(e).where(w).groupBy(e.provider, e.model).orderBy(desc(sql`count(*)`)),
    db.select({ code: sql<string>`coalesce(${e.errorCode}, 'unknown')`, n: sql<number>`count(*)::int` }).from(e).where(and(w, sql`not ${ok}`)).groupBy(sql`coalesce(${e.errorCode}, 'unknown')`).orderBy(desc(sql`count(*)`)),
  ]);
  return { range: r.key, since: r.since, bucketSeconds: r.bucketSec, totals: { ...t, failed: t.total - t.success, successRate: t.total ? t.success / t.total : null, costUnknown: t.total - t.costKnown, tokens: t.inTok + t.outTok }, series, byProvider, byModel, errors };
}

export async function budgetStatus(project: string, source: Source) {
  const [ws] = await db.select({ b: nxWorkspaces.monthlyBudgetUsd }).from(nxWorkspaces).where(eq(nxWorkspaces.id, project));
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [m] = await db.select({ cost: sql<number | null>`sum(${e.costUsd})::float`, unknown: sql<number>`(count(*) filter (where ${e.costUsd} is null and ${ok}))::int` }).from(e).where(scope(project, source, start));
  const budget = ws?.b == null ? null : Number(ws.b);
  const day = now.getUTCDate(), days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return { monthStart: start, budgetUsd: budget, monthToDateUsd: m.cost, utilization: budget && m.cost != null ? m.cost / budget : null, projectedMonthUsd: m.cost != null ? (m.cost / day) * days : null, executionsWithoutCost: m.unknown, projectionNote: "Linear projection of month-to-date known cost; excludes executions with unknown cost." };
}

export async function overview(project: string, source: Source) {
  const [summary, budget, recent, recentErrors, decisions, runs, [counts], provHealth, [openAlerts]] = await Promise.all([
    metricsSummary(project, source, "30d"), budgetStatus(project, source),
    db.select({ id: e.id, model: e.model, provider: e.provider, status: e.status, latencyMs: e.latencyMs, costUsd: e.costUsd, createdAt: e.createdAt, prompt: e.promptPreview, appName: e.appName }).from(e).where(scope(project, source)).orderBy(desc(e.createdAt)).limit(8),
    db.select({ id: e.id, model: e.model, provider: e.provider, errorCode: e.errorCode, error: e.errorMessage, createdAt: e.createdAt }).from(e).where(and(scope(project, source), sql`not ${ok}`)).orderBy(desc(e.createdAt)).limit(5),
    db.select({ id: nxRoutingDecisions.id, executionId: nxRoutingDecisions.executionId, strategy: nxRoutingDecisions.strategy, taskType: nxRoutingDecisions.taskType, model: nxRoutingDecisions.selectedModel, createdAt: nxRoutingDecisions.createdAt }).from(nxRoutingDecisions).where(and(eq(nxRoutingDecisions.project, project), eq(nxRoutingDecisions.source, source))).orderBy(desc(nxRoutingDecisions.createdAt)).limit(5),
    db.select({ id: nxEvalRuns.id, name: nxEvalRuns.name, model: nxEvalRuns.targetModel, status: nxEvalRuns.status, summary: nxEvalRuns.summary, createdAt: nxEvalRuns.createdAt }).from(nxEvalRuns).where(and(eq(nxEvalRuns.project, project), eq(nxEvalRuns.source, source))).orderBy(desc(nxEvalRuns.createdAt)).limit(5),
    db.select({ live: sql<number>`(count(*) filter (where ${e.source} = 'live'))::int`, demo: sql<number>`(count(*) filter (where ${e.source} = 'demo'))::int` }).from(e).where(eq(e.project, project)),
    db.select({ provider: nxProviders.provider }).from(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.status, "connected"))),
    db.select({ n: sql<number>`count(*)::int` }).from(nxAlerts).where(and(eq(nxAlerts.project, project), eq(nxAlerts.source, source), eq(nxAlerts.status, "open"))),
  ]);
  return { source, ...summary, budget, recent, recentErrors, decisions, evalRuns: runs, liveExecutions: counts.live, demoExecutions: counts.demo, connectedProviders: provHealth.map((p) => p.provider), openAlerts: openAlerts.n };
}

/* ───────── execution explorer ───────── */
export interface ExecFilters { q?: string; from?: string; to?: string; provider?: string; model?: string; status?: string; traceId?: string; executionId?: string; app?: string; origin?: string; sort?: string; dir?: string; page?: number; pageSize?: number }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dateOrThrow(v: string, name: string) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `Invalid ${name} date.`, "invalid_filter");
  return d;
}

export async function listExecutions(project: string, source: Source, f: ExecFilters) {
  const conds: (SQL | undefined)[] = [scope(project, source)];
  if (f.from) conds.push(gte(e.createdAt, dateOrThrow(f.from, "from")));
  if (f.to) conds.push(lte(e.createdAt, dateOrThrow(f.to, "to")));
  if (f.provider) conds.push(eq(e.provider, f.provider));
  if (f.model) conds.push(eq(e.model, f.model));
  if (f.status) { if (!["success", "failed"].includes(f.status)) throw new HttpError(400, "status must be success or failed.", "invalid_filter"); conds.push(eq(e.status, f.status)); }
  if (f.traceId) conds.push(eq(e.traceId, f.traceId.toLowerCase()));
  if (f.executionId) { if (!UUID.test(f.executionId)) throw new HttpError(400, "executionId must be a UUID.", "invalid_filter"); conds.push(eq(e.id, f.executionId)); }
  if (f.app) conds.push(eq(e.appName, f.app));
  if (f.origin) conds.push(eq(e.origin, f.origin));
  if (f.q?.trim()) { const q = `%${f.q.trim().replace(/[%_]/g, "\\$&")}%`; conds.push(or(ilike(e.promptPreview, q), ilike(e.responsePreview, q), ilike(e.errorMessage, q), ilike(e.appName, q))); }
  const where = and(...conds);
  const sortCol = { latency: e.latencyMs, cost: e.costUsd, tokens: sql`coalesce(${e.inputTokens},0)+coalesce(${e.outputTokens},0)`, created: e.createdAt }[f.sort ?? "created"] ?? e.createdAt;
  const page = Math.max(1, f.page ?? 1), pageSize = Math.min(100, Math.max(1, f.pageSize ?? 25));
  const [items, [{ n }], facets] = await Promise.all([
    db.select().from(e).where(where).orderBy(f.dir === "asc" ? asc(sortCol) : desc(sortCol)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(e).where(where),
    db.select({ provider: e.provider, model: e.model, app: e.appName }).from(e).where(scope(project, source)).groupBy(e.provider, e.model, e.appName).limit(200),
  ]);
  return { items, total: n, page, pageSize, facets: { models: [...new Set(facets.map((x) => `${x.provider}/${x.model}`))], providers: [...new Set(facets.map((x) => x.provider))], apps: [...new Set(facets.map((x) => x.app).filter(Boolean))] } };
}

export async function getExecution(project: string, id: string) {
  if (!UUID.test(id)) throw new HttpError(400, "Invalid execution id.", "invalid_id");
  const [x] = await db.select().from(e).where(and(eq(e.project, project), eq(e.id, id)));
  if (!x) throw new HttpError(404, "Execution not found.", "not_found");
  const [attempts, [decision], spans, logs, evals, pv] = await Promise.all([
    db.select().from(nxExecutionAttempts).where(and(eq(nxExecutionAttempts.project, project), eq(nxExecutionAttempts.executionId, id))).orderBy(nxExecutionAttempts.attemptNo),
    db.select().from(nxRoutingDecisions).where(and(eq(nxRoutingDecisions.project, project), eq(nxRoutingDecisions.executionId, id))),
    db.select().from(nxSpans).where(and(eq(nxSpans.project, project), eq(nxSpans.executionId, id))).orderBy(nxSpans.startedAt),
    db.select().from(nxLogs).where(and(eq(nxLogs.project, project), eq(nxLogs.executionId, id))).orderBy(nxLogs.createdAt),
    db.select({ id: nxEvalResults.id, runId: nxEvalResults.runId, status: nxEvalResults.status, overall: nxEvalResults.overallScore, scores: nxEvalResults.scores }).from(nxEvalResults).where(and(eq(nxEvalResults.project, project), eq(nxEvalResults.executionId, id))),
    x.promptVersionId ? db.select({ version: nxPromptVersions.version, name: nxPrompts.name }).from(nxPromptVersions).innerJoin(nxPrompts, eq(nxPrompts.id, nxPromptVersions.promptId)).where(eq(nxPromptVersions.id, x.promptVersionId)) : Promise.resolve([]),
  ]);
  return { execution: x, attempts, decision: decision ?? null, spans, logs, evaluations: evals, promptVersion: pv[0] ?? null };
}

/* ───────── traces & logs ───────── */
export async function listTraces(project: string, source: Source, page = 1, pageSize = 25, q?: string) {
  const s = nxSpans;
  const where = and(eq(s.project, project), eq(s.source, source), q ? sql`${s.traceId} like ${`${q.toLowerCase().replace(/[^0-9a-f]/g, "")}%`}` : undefined);
  const [items, [{ n }]] = await Promise.all([
    db.select({ traceId: s.traceId, spans: sql<number>`count(*)::int`, errors: sql<number>`(count(*) filter (where ${s.status} = 'error'))::int`, startedAt: sql<string>`min(${s.startedAt})`, durationMs: sql<number>`(extract(epoch from (max(${s.startedAt} + (${s.durationMs} || ' milliseconds')::interval) - min(${s.startedAt}))) * 1000)::int`, root: sql<string | null>`(array_agg(${s.name} order by ${s.startedAt}))[1]` })
      .from(s).where(where).groupBy(s.traceId).orderBy(desc(sql`min(${s.startedAt})`)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: sql<number>`count(distinct ${s.traceId})::int` }).from(s).where(where),
  ]);
  return { items, total: n, page, pageSize };
}

export async function getTrace(project: string, traceId: string) {
  if (!/^[0-9a-f]{32}$/i.test(traceId)) throw new HttpError(400, "Invalid trace id.", "invalid_id");
  const id = traceId.toLowerCase();
  const [spans, executions, logs] = await Promise.all([
    db.select().from(nxSpans).where(and(eq(nxSpans.project, project), eq(nxSpans.traceId, id))).orderBy(nxSpans.startedAt),
    db.select({ id: e.id, provider: e.provider, model: e.model, status: e.status, origin: e.origin, latencyMs: e.latencyMs, costUsd: e.costUsd, appName: e.appName }).from(e).where(and(eq(e.project, project), eq(e.traceId, id))),
    db.select().from(nxLogs).where(and(eq(nxLogs.project, project), eq(nxLogs.traceId, id))).orderBy(nxLogs.createdAt),
  ]);
  if (!spans.length) throw new HttpError(404, "Trace not found.", "not_found");
  return { traceId: id, spans, executions, logs, format: "OpenTelemetry-compatible ids (trace 16 bytes, span 8 bytes hex); exported as JSON, not OTLP wire format." };
}

export interface LogFilters { level?: string; event?: string; provider?: string; model?: string; traceId?: string; executionId?: string; from?: string; to?: string; q?: string; page?: number; pageSize?: number }
export async function listLogs(project: string, source: Source, f: LogFilters) {
  const l = nxLogs;
  if (f.executionId && !UUID.test(f.executionId)) throw new HttpError(400, "executionId must be a UUID.", "invalid_filter");
  const where = and(eq(l.project, project), eq(l.source, source), f.level ? eq(l.level, f.level) : undefined, f.event ? eq(l.event, f.event) : undefined, f.provider ? eq(l.provider, f.provider) : undefined, f.model ? eq(l.model, f.model) : undefined,
    f.traceId ? eq(l.traceId, f.traceId.toLowerCase()) : undefined, f.executionId ? eq(l.executionId, f.executionId) : undefined, f.from ? gte(l.createdAt, dateOrThrow(f.from, "from")) : undefined, f.to ? lte(l.createdAt, dateOrThrow(f.to, "to")) : undefined,
    f.q ? ilike(l.message, `%${f.q.replace(/[%_]/g, "\\$&")}%`) : undefined);
  const page = Math.max(1, f.page ?? 1), pageSize = Math.min(200, f.pageSize ?? 50);
  const [items, [{ n }]] = await Promise.all([db.select().from(l).where(where).orderBy(desc(l.createdAt)).limit(pageSize).offset((page - 1) * pageSize), db.select({ n: sql<number>`count(*)::int` }).from(l).where(where)]);
  return { items, total: n, page, pageSize };
}

export async function recordCustomScore(project: string, executionId: string, actor: string, score: { metric: string; score: number; reasoning?: string }) {
  const [x] = await db.select({ traceId: e.traceId, provider: e.provider, model: e.model }).from(e).where(and(eq(e.project, project), eq(e.id, executionId)));
  if (!x) throw new HttpError(404, "Execution not found.", "not_found");
  const [row] = await db.insert(nxLogs).values({ project, level: "info", event: "evaluation", message: `Custom score ${score.metric}=${score.score}${score.reasoning ? ` — ${score.reasoning.slice(0, 200)}` : ""}`, executionId, traceId: x.traceId, provider: x.provider, model: x.model, attributes: { custom: true, metric: score.metric, score: score.score, reasoning: score.reasoning, submittedBy: actor }, source: "live" }).returning({ id: nxLogs.id });
  return { id: row.id };
}

/* ───────── costs ───────── */
export async function costAnalytics(project: string, source: Source, rangeKey?: string | null) {
  const r = parseRange(rangeKey);
  const prevSince = new Date(r.since.getTime() - r.ms);
  const w = scope(project, source, r.since);
  const day = sql<string>`to_char(${e.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;
  const [daily, byModel, byProvider, byApp, top, [cur], [prev], budget, unpriced, pricedKinds] = await Promise.all([
    db.select({ day, cost: sql<number | null>`sum(${e.costUsd})::float`, n: sql<number>`count(*)::int`, unknown: sql<number>`(count(*) filter (where ${e.costUsd} is null and ${ok}))::int` }).from(e).where(w).groupBy(day).orderBy(day),
    db.select({ provider: e.provider, model: e.model, cost: sql<number | null>`sum(${e.costUsd})::float`, n: sql<number>`count(*)::int`, tokens: sql<number>`(coalesce(sum(${e.inputTokens}),0)+coalesce(sum(${e.outputTokens}),0))::bigint::float` }).from(e).where(w).groupBy(e.provider, e.model).orderBy(desc(sql`sum(${e.costUsd})`)),
    db.select({ provider: e.provider, cost: sql<number | null>`sum(${e.costUsd})::float`, n: sql<number>`count(*)::int` }).from(e).where(w).groupBy(e.provider).orderBy(desc(sql`sum(${e.costUsd})`)),
    db.select({ app: sql<string>`coalesce(${e.appName}, '(unlabelled)')`, cost: sql<number | null>`sum(${e.costUsd})::float`, n: sql<number>`count(*)::int` }).from(e).where(w).groupBy(sql`coalesce(${e.appName}, '(unlabelled)')`).orderBy(desc(sql`sum(${e.costUsd})`)),
    db.select({ id: e.id, provider: e.provider, model: e.model, cost: e.costUsd, kind: e.costKind, createdAt: e.createdAt }).from(e).where(and(w, sql`${e.costUsd} is not null`)).orderBy(desc(e.costUsd)).limit(10),
    db.select({ cost: sql<number | null>`sum(${e.costUsd})::float` }).from(e).where(w),
    db.select({ cost: sql<number | null>`sum(${e.costUsd})::float` }).from(e).where(scope(project, source, prevSince, r.since)),
    budgetStatus(project, source),
    db.select({ provider: e.provider, model: e.model, n: sql<number>`count(*)::int` }).from(e).where(and(w, ok, sql`${e.costUsd} is null`)).groupBy(e.provider, e.model).orderBy(desc(sql`count(*)`)),
    db.select({ kind: e.costKind, n: sql<number>`count(*)::int` }).from(e).where(w).groupBy(e.costKind),
  ]);
  return {
    range: r.key, source, daily, byModel, byProvider, byApp, topExecutions: top, totalUsd: cur.cost, previousPeriodUsd: prev.cost, trendPct: cur.cost != null && prev.cost ? ((cur.cost - prev.cost) / prev.cost) * 100 : null,
    budget, unpricedModels: unpriced, kinds: pricedKinds,
    notes: ["Totals include only executions with a cost basis (verified pricing, provider-reported, or — in demo mode — illustrative prices).", "Executions on models without verified pricing are counted in “unpriced models” and never guessed."],
  };
}

/* ───────── alerts ───────── */
const DEFAULT_RULES = [
  { name: "Error rate above 20%", kind: "error_rate", threshold: 0.2, windowMinutes: 60, minSamples: 10 },
  { name: "P95 latency above 10s", kind: "latency_p95", threshold: 10_000, windowMinutes: 60, minSamples: 10 },
  { name: "Cost spike (3× baseline)", kind: "cost_spike", threshold: 3, windowMinutes: 60, minSamples: 10 },
  { name: "Token usage anomaly (4× baseline)", kind: "token_anomaly", threshold: 4, windowMinutes: 60, minSamples: 10 },
  { name: "Provider circuit open", kind: "provider_down", threshold: 1, windowMinutes: 15, minSamples: 3 },
  { name: "Budget at 80%", kind: "budget", threshold: 0.8, windowMinutes: 60, minSamples: 1 },
] as const;
export const ALERT_KINDS = DEFAULT_RULES.map((r) => r.kind);

export async function listAlertRules(project: string, source: Source) {
  if (source === "live") {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(nxAlertRules).where(and(eq(nxAlertRules.project, project), eq(nxAlertRules.source, "live")));
    if (!n) await db.insert(nxAlertRules).values(DEFAULT_RULES.map((r) => ({ ...r, project, source: "live" as const })));
  }
  return { items: await db.select().from(nxAlertRules).where(and(eq(nxAlertRules.project, project), eq(nxAlertRules.source, source))).orderBy(nxAlertRules.createdAt), kinds: ALERT_KINDS };
}
export async function saveAlertRule(project: string, input: { name: string; kind: string; threshold: number; windowMinutes: number; minSamples: number; enabled: boolean }, id?: string) {
  if (!ALERT_KINDS.includes(input.kind as (typeof ALERT_KINDS)[number])) throw new HttpError(400, "Unknown alert kind.", "validation_error");
  if (id) {
    const [r] = await db.update(nxAlertRules).set(input).where(and(eq(nxAlertRules.project, project), eq(nxAlertRules.id, id), eq(nxAlertRules.source, "live"))).returning();
    if (!r) throw new HttpError(404, "Rule not found.", "not_found");
    return r;
  }
  const [r] = await db.insert(nxAlertRules).values({ ...input, project, source: "live" }).returning();
  return r;
}
export async function deleteAlertRule(project: string, id: string) {
  const r = await db.delete(nxAlertRules).where(and(eq(nxAlertRules.project, project), eq(nxAlertRules.id, id), eq(nxAlertRules.source, "live"))).returning({ id: nxAlertRules.id });
  if (!r.length) throw new HttpError(404, "Rule not found.", "not_found");
  return { deleted: true };
}

export async function listAlerts(project: string, source: Source, status?: string) {
  const a = nxAlerts;
  return { items: await db.select().from(a).where(and(eq(a.project, project), eq(a.source, source), status ? eq(a.status, status) : undefined)).orderBy(desc(a.createdAt)).limit(200) };
}
export async function setAlertStatus(project: string, id: string, actor: string, status: "acknowledged" | "resolved") {
  const [r] = await db.update(nxAlerts).set({ status, acknowledgedBy: actor, acknowledgedAt: new Date() }).where(and(eq(nxAlerts.project, project), eq(nxAlerts.id, id), eq(nxAlerts.source, "live"), sql`${nxAlerts.status} <> 'resolved'`)).returning();
  if (!r) throw new HttpError(404, "Alert not found or already resolved (demo alerts are read-only).", "not_found");
  return r;
}

/** Evaluates live rules. Alerts are deduplicated per (rule, subject) until the condition clears, so users are not spammed. */
export async function evaluateAlerts(project: string) {
  const { items: rules } = await listAlertRules(project, "live");
  const raised: string[] = [];
  const existing = await db.select().from(nxAlerts).where(and(eq(nxAlerts.project, project), eq(nxAlerts.source, "live"), sql`${nxAlerts.status} in ('open','acknowledged')`));
  const active = new Map(existing.map((a) => [a.dedupeKey, a]));
  const fired = new Set<string>();

  const fire = async (rule: typeof rules[number], subject: string, severity: string, message: string, details: Record<string, unknown>) => {
    const key = `${rule.id}:${subject}`;
    fired.add(key);
    if (active.has(key)) return;
    const r = await db.insert(nxAlerts).values({ project, ruleId: rule.id, kind: rule.kind, severity, message, details, dedupeKey: key, source: "live" }).onConflictDoNothing().returning({ id: nxAlerts.id });
    if (r.length) { raised.push(message); await db.insert(nxActivity).values({ project, type: "alert.raised", actor: "alerts", message, source: "live" }); }
  };

  for (const rule of rules.filter((r) => r.enabled)) {
    const since = new Date(Date.now() - rule.windowMinutes * 60_000);
    const base = { since, win: scope(project, "live", since) };
    if (rule.kind === "error_rate") {
      const [x] = await db.select({ n: sql<number>`count(*)::int`, f: sql<number>`(count(*) filter (where not ${ok}))::int` }).from(e).where(base.win);
      if (x.n >= rule.minSamples && x.f / x.n >= rule.threshold) await fire(rule, "all", "critical", `Error rate ${(x.f / x.n * 100).toFixed(0)}% over the last ${rule.windowMinutes} min (${x.f}/${x.n}) exceeds ${(rule.threshold * 100).toFixed(0)}%.`, { failed: x.f, total: x.n });
    } else if (rule.kind === "latency_p95") {
      const [x] = await db.select({ n: sql<number>`(count(*) filter (where ${ok}))::int`, p95: pctl(0.95) }).from(e).where(base.win);
      if (x.n >= rule.minSamples && x.p95 != null && x.p95 >= rule.threshold) await fire(rule, "all", "warning", `P95 latency ${Math.round(x.p95)}ms over the last ${rule.windowMinutes} min exceeds ${rule.threshold}ms.`, { p95: x.p95, samples: x.n });
    } else if (rule.kind === "cost_spike" || rule.kind === "token_anomaly") {
      const col = rule.kind === "cost_spike" ? sql`coalesce(${e.costUsd},0)::float` : sql`(coalesce(${e.inputTokens},0)+coalesce(${e.outputTokens},0))::float`;
      const baseSince = new Date(Date.now() - 7 * 86_400_000);
      const [cur] = await db.select({ n: sql<number>`count(*)::int`, v: sql<number>`coalesce(sum(${col}),0)::float` }).from(e).where(base.win);
      const [hist] = await db.select({ v: sql<number>`coalesce(sum(${col}),0)::float` }).from(e).where(scope(project, "live", baseSince, since));
      const windows = (7 * 24 * 60 - rule.windowMinutes) / rule.windowMinutes;
      const avg = windows > 0 ? hist.v / windows : 0;
      if (cur.n >= rule.minSamples && avg > 0 && cur.v >= avg * rule.threshold) await fire(rule, "all", "warning", `${rule.kind === "cost_spike" ? "Cost" : "Token usage"} in the last ${rule.windowMinutes} min is ${(cur.v / avg).toFixed(1)}× the 7-day per-window average.`, { current: cur.v, baselineAvg: avg });
    } else if (rule.kind === "provider_down") {
      const hs = await db.select().from(nxProviderHealth).where(eq(nxProviderHealth.project, project));
      for (const h of hs) if (h.state === "open") await fire(rule, h.provider, "critical", `Circuit breaker is open for ${h.provider} after ${h.consecutiveFailures} consecutive failures. Last error: ${h.lastError ?? "n/a"}`, { provider: h.provider });
    } else if (rule.kind === "budget") {
      const b = await budgetStatus(project, "live");
      if (b.utilization != null && b.utilization >= rule.threshold) await fire(rule, "all", b.utilization >= 1 ? "critical" : "warning", `Month-to-date cost is ${(b.utilization * 100).toFixed(0)}% of the $${b.budgetUsd} monthly budget.`, { monthToDateUsd: b.monthToDateUsd });
    }
  }
  const stale = existing.filter((a) => !fired.has(a.dedupeKey) && a.ruleId);
  for (const a of stale) await db.update(nxAlerts).set({ status: "resolved" }).where(and(eq(nxAlerts.id, a.id), eq(nxAlerts.project, project)));
  return { raised: raised.length, resolved: stale.length };
}

export async function listActivity(project: string, source: Source, limit = 100) {
  return { items: await db.select().from(nxActivity).where(and(eq(nxActivity.project, project), eq(nxActivity.source, source))).orderBy(desc(nxActivity.createdAt)).limit(limit) };
}
