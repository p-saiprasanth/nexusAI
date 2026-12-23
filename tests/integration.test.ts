/** Integration tests against the real Postgres database; provider HTTP is mocked at the fetch boundary. */
import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../src/db";
import { nxEvalResults, nxExecutions, nxLogs, nxProviderHealth, nxRoutingDecisions, nxSpans } from "../src/db/schema";
import { connectProvider } from "../src/control";
import { runExecution, recordExternal } from "../src/execution";
import { clearDemo, seedDemo } from "../src/seed";
import * as evals from "../src/services/evals";
import * as obs from "../src/services/observability";
import * as routing from "../src/services/routing";
import * as ws from "../src/services/workspace";
import { HttpError } from "../src/lib/http";

process.env.NX_ENCRYPTION_KEY = "integration-test-key-0123456789abcdef";
const A = `ws_${randomBytes(12).toString("hex")}`;
const B = `ws_${randomBytes(12).toString("hex")}`;
const realFetch = globalThis.fetch;
let mock: (url: string, body: Record<string, any>) => Response | Promise<Response>; // eslint-disable-line @typescript-eslint/no-explicit-any

const openaiOk = (text: string, i = 11, o = 7) => new Response(JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: i, completion_tokens: o } }), { status: 200 });
const anthropicOk = (text: string, i = 11, o = 7) => new Response(JSON.stringify({ content: [{ text }], usage: { input_tokens: i, output_tokens: o } }), { status: 200 });

before(async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => mock(String(url), init?.body ? JSON.parse(String(init.body)) : {})) as typeof fetch;
  await seedDemo(A);
  await seedDemo(B);
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const p of [A, B]) {
    await clearDemo(p);
    await db.execute(sql`delete from nx_eval_datasets where project = ${p}`);
    for (const t of ["nx_executions", "nx_eval_judges", "nx_model_pricing", "nx_providers", "nx_models", "nx_activity", "nx_profiles", "nx_provider_health", "nx_alert_rules", "nx_alerts", "nx_prompts", "nx_routing_policies", "nx_jobs"]) await db.execute(sql.raw(`delete from ${t} where project = '${p}'`));
  }
  await pool.end();
});

test("seed is idempotent and demo/live are isolated", async () => {
  const again = await seedDemo(A);
  assert.equal(again.executions, 0);
  assert.equal(again.evalResults, 0);
  const live = await obs.metricsSummary(A, "live", "30d");
  assert.equal(live.totals.total, 0, "demo rows never leak into live metrics");
  const demo = await obs.metricsSummary(A, "demo", "30d");
  assert.ok(demo.totals.total > 40);
});

test("dashboard metrics agree with execution rows", async () => {
  const m = await obs.metricsSummary(A, "demo", "30d");
  const [raw] = await db.select({ n: sql<number>`count(*)::int`, ok: sql<number>`(count(*) filter (where status='success'))::int`, tok: sql<number>`coalesce(sum(input_tokens),0)+coalesce(sum(output_tokens),0)`, cost: sql<number>`coalesce(sum(cost_usd),0)::float` }).from(nxExecutions).where(and(eq(nxExecutions.project, A), eq(nxExecutions.source, "demo")));
  assert.equal(m.totals.total, raw.n);
  assert.equal(m.totals.success, raw.ok);
  assert.equal(Math.round(m.totals.tokens), Number(raw.tok));
  assert.ok(Math.abs((m.totals.cost ?? 0) - raw.cost) < 1e-9);
  assert.equal(m.byModel.reduce((a, x) => a + x.n, 0), raw.n);
  assert.equal(m.series.reduce((a, x) => a + x.n, 0), raw.n);
  assert.ok(m.totals.p95! >= m.totals.p50!);
  const c = await obs.costAnalytics(A, "demo", "30d");
  assert.ok(Math.abs(c.byModel.reduce((a, x) => a + (x.cost ?? 0), 0) - (m.totals.cost ?? 0)) < 1e-9);
  assert.ok(c.daily.length > 0);
});

test("seeded costs follow the pricing formula", async () => {
  const rows = await db.select().from(nxExecutions).where(and(eq(nxExecutions.project, A), eq(nxExecutions.source, "demo"), eq(nxExecutions.origin, "gateway"), eq(nxExecutions.status, "success"))).limit(25);
  const prices: Record<string, [number, number]> = { "gpt-4o-mini": [0.15, 0.6], "claude-sonnet-4-5": [3, 15], "gemini-2.5-flash": [0.3, 2.5], "mistral-small-latest": [0.2, 0.6], "deepseek-chat": [0.27, 1.1], "llama-3.3-70b-versatile": [0.59, 0.79] };
  for (const r of rows) {
    const [i, o] = prices[r.model];
    assert.ok(Math.abs(Number(r.costUsd) - (r.inputTokens! * i + r.outputTokens! * o) / 1e6) < 1e-7, `${r.model} cost mismatch`);
    assert.equal(r.costKind, "illustrative");
  }
});

test("evaluation summaries agree with individual results; routing analytics agree with decisions", async () => {
  const { items } = await evals.listRuns(A, "demo");
  assert.equal(items.length, 5);
  for (const run of items) {
    const d = await evals.getRun(A, run.id, { pageSize: 100 });
    const res = d.results;
    const scored = res.map((r) => r.overallScore).filter((x): x is number => x != null);
    const avg = scored.reduce((a, b) => a + b, 0) / scored.length;
    assert.ok(Math.abs((d.run.summary as { overall: number }).overall - avg) < 1e-9, `${run.name} overall`);
    assert.equal(res.length, run.total);
    for (const m of d.metrics) {
      const vals = res.map((r) => r.scores[m.metric]?.score).filter((x): x is number => x != null);
      assert.ok(Math.abs(m.avgScore! - vals.reduce((a, b) => a + b, 0) / vals.length) < 1e-9, `${m.metric} avg`);
    }
  }
  assert.ok(items.some((r) => r.status === "partial"), "one demo run contains a provider error");
  const ra = await routing.routingAnalytics(A, "demo", 30);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(nxRoutingDecisions).where(and(eq(nxRoutingDecisions.project, A), eq(nxRoutingDecisions.source, "demo")));
  assert.equal(ra.decisions, n);
  assert.equal(ra.byStrategy.reduce((a, s) => a + s.n, 0), n);
  assert.ok(ra.savings.comparableExecutions > 0 && ra.savings.savedUsd != null);
});

test("comparison requires the same dataset version and reports metric deltas", async () => {
  const { items } = await evals.listRuns(A, "demo");
  const sup = items.filter((r) => r.datasetName.startsWith("Support"));
  assert.equal(sup.length, 3);
  const cmp = await evals.compareRuns(A, sup[0].id, sup[1].id);
  assert.ok(cmp.metrics.length >= 4 && cmp.pairedCases === 8);
  const other = items.find((r) => !r.datasetName.startsWith("Support"))!;
  await assert.rejects(evals.compareRuns(A, sup[0].id, other.id), (e) => e instanceof HttpError && e.code === "dataset_mismatch");
});

test("tenant isolation: workspace B cannot read or mutate workspace A resources", async () => {
  const [x] = await db.select().from(nxExecutions).where(eq(nxExecutions.project, A)).limit(1);
  const [t] = await db.select().from(nxSpans).where(eq(nxSpans.project, A)).limit(1);
  const ds = (await evals.listDatasets(A, "demo")).items[0];
  const run = (await evals.listRuns(A, "demo")).items[0];
  const notFound = (e: unknown) => e instanceof HttpError && e.status === 404;
  await assert.rejects(obs.getExecution(B, x.id), notFound);
  await assert.rejects(obs.getTrace(B, t.traceId), notFound);
  await assert.rejects(evals.getDataset(B, ds.id), notFound);
  await assert.rejects(evals.getRun(B, run.id), notFound);
  await assert.rejects(evals.deleteDataset(B, "x", ds.id), notFound);
  await assert.rejects(evals.createRun(B, "t", { name: "x", datasetId: ds.id, provider: "openai", model: "gpt-4o-mini", metrics: ["answer_correctness"] }), (e) => e instanceof HttpError);
  const list = await obs.listExecutions(B, "demo", { pageSize: 100 });
  assert.ok(list.items.every((i) => i.project === B));
  const byId = await obs.listExecutions(B, "demo", { executionId: x.id });
  assert.equal(byId.total, 0);
  assert.equal((await obs.listLogs(B, "demo", { traceId: t.traceId })).total, 0);
  await assert.rejects(ws.testPromptVersion({ kind: "session", workspaceId: B, role: "owner", actor: "t" }, (await ws.listPrompts(A, "demo")).items[0].id, {}), notFound);
});

test("no provider configured → clear 409; invalid filters → 400", async () => {
  await assert.rejects(runExecution(B, { prompt: "hello" }), (e: any) => e.code === "no_provider" && e.status === 409); // eslint-disable-line @typescript-eslint/no-explicit-any
  await assert.rejects(obs.listExecutions(B, "live", { from: "not-a-date" }), (e) => e instanceof HttpError && e.status === 400);
  await assert.rejects(obs.listExecutions(B, "live", { status: "weird" }), (e) => e instanceof HttpError && e.status === 400);
});

test("gateway: transport failure → retry with backoff → fallback; everything persisted and correlated", async () => {
  await connectProvider(A, "test", "openai", "sk-test-aaaaaaaaaaaaaaaa");
  await connectProvider(A, "test", "anthropic", "sk-ant-test-bbbbbbbbbbbb");
  let openaiCalls = 0;
  mock = (url) => {
    if (url.includes("openai.com")) { openaiCalls++; return new Response("upstream down", { status: 503 }); }
    return anthropicOk("Hello from Claude", 100, 50);
  };
  const r = await runExecution(A, { prompt: "Say hello. My email is jane@example.com and key sk-abcdefghijklmnopqrstuvwx", provider: "openai", model: "gpt-4o-mini", appName: "itest", idempotencyKey: "idem-key-0001", origin: "gateway" });
  assert.equal(r.status, "success");
  assert.equal(r.provider, "anthropic");
  assert.equal(r.fallbackUsed, true);
  assert.equal(r.retryCount, 1);
  assert.equal(openaiCalls, 2, "initial + exactly one retry (bounded)");
  assert.equal(r.attempts, 3);
  assert.equal(r.costUsd, null, "no verified pricing → unknown, never guessed");
  assert.equal(r.costKind, "unknown");
  const d = await obs.getExecution(A, r.id);
  assert.deepEqual(d.attempts.map((a) => a.kind), ["initial", "retry", "fallback"]);
  assert.deepEqual(d.attempts.map((a) => a.status), ["failed", "failed", "success"]);
  assert.equal(d.attempts[0].errorCode, "server");
  assert.ok(d.decision && d.decision.candidates.length > 0 && d.decision.reason.length > 10);
  assert.ok(d.spans.some((s) => s.name === "gateway.request") && d.spans.filter((s) => s.name === "provider.call").length === 3);
  assert.ok(d.spans.every((s) => s.traceId === r.traceId));
  assert.ok(d.logs.some((l) => l.event === "fallback") && d.logs.some((l) => l.event === "retry") && d.logs.some((l) => l.event === "provider_error"));
  assert.ok(!d.execution.promptPreview.includes("jane@example.com") && !d.execution.promptPreview.includes("sk-abcdefghijklmnopqrstuvwx"), "prompt redacted before storage");
  assert.ok(!JSON.stringify(d.logs).includes("sk-test-aaaa"), "provider key never logged");
  const [h] = await db.select().from(nxProviderHealth).where(and(eq(nxProviderHealth.project, A), eq(nxProviderHealth.provider, "openai")));
  assert.equal(h.consecutiveFailures, 2);
  // idempotency
  const again = await runExecution(A, { prompt: "different text", idempotencyKey: "idem-key-0001" });
  assert.equal(again.id, r.id);
  assert.equal(again.replayed, true);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(nxExecutions).where(and(eq(nxExecutions.project, A), eq(nxExecutions.idempotencyKey, "idem-key-0001")));
  assert.equal(n, 1);
});

test("verified pricing produces transparent estimated cost; unverified is rejected without a source", async () => {
  await assert.rejects(ws.addPrice(A, "t", { provider: "anthropic", model: "claude-sonnet-4-5", inputPerMtok: 3, outputPerMtok: 15, verification: "verified" }), (e) => e instanceof HttpError && e.status === 400);
  await ws.addPrice(A, "t", { provider: "anthropic", model: "claude-sonnet-4-5", inputPerMtok: 3, outputPerMtok: 15, verification: "verified", sourceUrl: "https://example.com/pricing", effectiveFrom: "2025-01-01" });
  mock = () => anthropicOk("priced", 1000, 500);
  const r = await runExecution(A, { prompt: "price me", provider: "anthropic", model: "claude-sonnet-4-5", strictPin: true });
  assert.equal(r.costKind, "estimated");
  assert.ok(Math.abs(r.costUsd! - (1000 * 3 + 500 * 15) / 1e6) < 1e-12);
});

test("strict pin never falls back; all-fail returns failed execution with error code", async () => {
  mock = () => new Response("bad key", { status: 401 });
  const r = await runExecution(A, { prompt: "x y z", provider: "anthropic", model: "claude-sonnet-4-5", strictPin: true });
  assert.equal(r.status, "failed");
  assert.equal(r.errorCode, "auth");
  assert.equal(r.attempts, 1, "auth errors are not retried");
  assert.equal(r.fallbackUsed, false);
});

test("ingest API path records external executions with cost, spans and idempotency", async () => {
  const a = await recordExternal(A, { app: "ext", provider: "anthropic", model: "claude-sonnet-4-5", input: "q", output: "a", status: "success", inputTokens: 200, outputTokens: 100, latencyMs: 640, spans: [{ name: "retrieval", durationMs: 120 }], idempotencyKey: "ingest-key-01" });
  assert.equal(a.costKind, "estimated");
  const b = await recordExternal(A, { provider: "anthropic", model: "claude-sonnet-4-5", status: "success", idempotencyKey: "ingest-key-01" });
  assert.equal(b.id, a.id);
  const rep = await recordExternal(A, { provider: "openai", model: "gpt-4o-mini", status: "success", inputTokens: 1, outputTokens: 1, costUsd: 0.42 });
  assert.equal(rep.costKind, "provider_reported");
  const t = await obs.getTrace(A, a.traceId);
  assert.ok(t.spans.length === 2 && t.spans.some((s) => s.name === "retrieval"));
  const logs = await db.select().from(nxLogs).where(eq(nxLogs.traceId, a.traceId));
  assert.ok(logs.length >= 1);
});

test("evaluation: datasets → versioned run → async worker → persisted results; edge cases", async () => {
  const ds = await evals.createDataset(A, "t", "itest-ds");
  await assert.rejects(evals.createDataset(A, "t", "itest-ds"), (e) => e instanceof HttpError && e.status === 409);
  await assert.rejects(evals.createRun(A, "t", { name: "empty", datasetId: ds.id, provider: "anthropic", model: "claude-sonnet-4-5", metrics: ["answer_correctness"] }), (e) => e instanceof HttpError && e.code === "empty_dataset");
  const imp = await evals.importCases(A, ds.id, "csv", "question,answer\nCapital of France?,Paris\nCapital of Japan?,Tokyo\n");
  assert.equal(imp.inserted, 2);
  await assert.rejects(evals.importCases(A, ds.id, "jsonl", "garbage"), (e) => e instanceof HttpError && e.code === "invalid_dataset");
  await assert.rejects(evals.createRun(A, "t", { name: "j", datasetId: ds.id, provider: "anthropic", model: "claude-sonnet-4-5", metrics: ["relevance"] }), (e) => e instanceof HttpError && e.code === "judge_required");
  mock = (_u, body) => anthropicOk(JSON.stringify(body).includes("France") ? "Paris" : "Probably Kyoto", 20, 3);
  const run = await evals.createRun(A, "t", { name: "itest-run", datasetId: ds.id, provider: "anthropic", model: "claude-sonnet-4-5", metrics: ["answer_correctness", "lexical_similarity"], concurrency: 2 });
  assert.equal(run.status, "queued");
  assert.equal(run.total, 2);
  await evals.drainJobs();
  const d = await evals.getRun(A, run.id);
  assert.equal(d.run.status, "completed");
  assert.equal(d.results.length, 2);
  const byInput = Object.fromEntries(d.results.map((r) => [r.input, r]));
  assert.equal(byInput["Capital of France?"].overallScore, 1);
  assert.equal(byInput["Capital of France?"].status, "passed");
  assert.equal(byInput["Capital of Japan?"].status, "failed");
  assert.ok(Math.abs((d.run.summary as { overall: number }).overall - 0.5) < 1e-9);
  assert.equal(d.results[0].costKind, "estimated");
  assert.ok(d.results.every((r) => r.executionId));
  const ex = await obs.getExecution(A, d.results[0].executionId!);
  assert.equal(ex.execution.origin, "evaluation");
  assert.ok(ex.evaluations.length === 1 && ex.spans.some((s) => s.name === "evaluation"), "evaluation outcome attached to the trace");
  // re-processing the same run is a no-op (idempotent) and dataset edits do not mutate the frozen version
  await evals.processRun(run.id);
  assert.equal((await evals.getRun(A, run.id)).results.length, 2);
  await evals.addCases(A, ds.id, [{ input: "extra", expectedOutput: null, referenceContext: null, criteria: null, tags: [], metadata: null }]);
  const v2 = await evals.snapshotVersion(A, ds.id);
  assert.equal(v2.version, 2);
  assert.equal((await evals.snapshotVersion(A, ds.id)).id, v2.id, "unchanged head reuses the version");
});

test("evaluation: partial failures and malformed judge replies are handled safely", async () => {
  const ds = await evals.createDataset(A, "t", "itest-ds-2");
  await evals.importCases(A, ds.id, "jsonl", '{"input":"ok case","expected_output":"fine"}\n{"input":"boom case","expected_output":"fine"}\n');
  const judge = await evals.createJudge(A, { name: "itest-judge", provider: "openai", model: "gpt-4o-mini" });
  let judgeCalls = 0;
  mock = (url, body) => {
    const text = JSON.stringify(body);
    if (url.includes("openai.com")) { judgeCalls++; return judgeCalls % 2 === 1 ? openaiOk("Sorry, I cannot produce JSON") : openaiOk('{"metrics":{"relevance":{"score":0.9,"reasoning":"on topic","failure_categories":[]}}}'); }
    if (text.includes("boom")) return new Response("no", { status: 400 });
    return anthropicOk("fine");
  };
  const run = await evals.createRun(A, "t", { name: "itest-partial", datasetId: ds.id, provider: "anthropic", model: "claude-sonnet-4-5", judgeId: judge.id, metrics: ["answer_correctness", "relevance"], maxRetries: 0 });
  await evals.drainJobs();
  const d = await evals.getRun(A, run.id);
  assert.equal(d.run.status, "partial");
  const ok = d.results.find((r) => r.input === "ok case")!;
  const bad = d.results.find((r) => r.input === "boom case")!;
  assert.equal(bad.status, "error");
  assert.equal(ok.scores.relevance.score, 0.9, "repair attempt succeeded after a malformed first reply");
  assert.ok(ok.scores.relevance.method.includes("gpt-4o-mini"), "evaluator model is exposed");
  assert.ok(d.judge?.disclaimer);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(nxEvalResults).where(eq(nxEvalResults.runId, run.id));
  assert.equal(n, 2);
});

test("alerts: raised once, deduplicated, acknowledged and resolved", async () => {
  const rules = await obs.listAlertRules(A, "live");
  const er = rules.items.find((r) => r.kind === "error_rate")!;
  await obs.saveAlertRule(A, { name: er.name, kind: er.kind, threshold: 0.05, windowMinutes: 120, minSamples: 3, enabled: true }, er.id);
  const first = await obs.evaluateAlerts(A);
  assert.ok(first.raised >= 1);
  const second = await obs.evaluateAlerts(A);
  assert.equal(second.raised, 0, "no duplicate alert while one is open");
  const open = (await obs.listAlerts(A, "live", "open")).items[0];
  const acked = await obs.setAlertStatus(A, open.id, "t", "acknowledged");
  assert.equal(acked.status, "acknowledged");
  assert.equal((await obs.evaluateAlerts(A)).raised, 0, "acknowledged alerts are not re-raised while the condition persists");
  await assert.rejects(obs.setAlertStatus(B, open.id, "t", "resolved"), (e) => e instanceof HttpError && e.status === 404);
});

test("routing preview explains decisions and uses measured history", async () => {
  const p = await routing.previewRoute(A, "live", { prompt: "Summarise this ticket" });
  assert.ok(p.selected && p.candidates.length >= 2 && p.reason.includes("ranked first"));
  assert.equal(p.classification.taskType, "summarization");
  const h = await routing.providerHealth(A, "live");
  const openai = h.items.find((i) => i.provider === "openai")!;
  assert.ok(openai.attempts24h >= 2 && openai.successRate24h! < 1);
});

test("prompt versions: numbering, variables, diff, and execution association", async () => {
  const p = await ws.createPrompt(A, "t", { name: "itest-prompt", template: "Hello {{name}}, summarise {{doc}}" });
  const v2 = await ws.addPromptVersion(A, "t", p.id, { template: "Hello {{name}}.\nSummarise {{doc}} briefly." });
  assert.equal(v2.version, 2);
  assert.deepEqual(v2.variables, ["name", "doc"]);
  const det = await ws.getPrompt(A, p.id);
  const cmp = await ws.comparePromptVersions(A, det.versions[1].id, det.versions[0].id);
  assert.ok(cmp.diff.some((d) => d.op === "add") && cmp.diff.some((d) => d.op === "del"));
  mock = () => anthropicOk("ok");
  await assert.rejects(ws.testPromptVersion({ kind: "session", workspaceId: A, role: "owner", actor: "t" }, v2.id, { name: "x" }, { provider: "anthropic", model: "claude-sonnet-4-5" }), (e) => e instanceof HttpError && /Missing variable/.test(e.message));
  const r = await ws.testPromptVersion({ kind: "session", workspaceId: A, role: "owner", actor: "t" }, v2.id, { name: "Ann", doc: "the report" }, { provider: "anthropic", model: "claude-sonnet-4-5" });
  assert.equal(r.status, "success");
  const after = await ws.getPrompt(A, p.id);
  assert.equal(after.versions[0].stats?.n, 1);
});
