/** /api/v1 router. Declarative table: method + pattern + required role/scope + handler. Services hold all business logic. */
import { after } from "next/server";
import { z } from "zod";
import { CATALOG } from "@/catalog";
import * as control from "@/control";
import { ExecError, recordExternal, runExecution } from "@/execution";
import { METRICS } from "@/engine/metrics";
import { ROLES, type Ctx, type Need, requireCtx, resolveCtx } from "@/lib/auth";
import { HttpError, parse, rateLimit, readJson } from "@/lib/http";
import { clearDemo, seedDemo, FOUNDER_PROFILE } from "@/seed";
import * as evals from "@/services/evals";
import * as obs from "@/services/observability";
import * as routing from "@/services/routing";
import * as ws from "@/services/workspace";
import type { Source } from "@/db/schema";

export interface Call {
  req: Request;
  ctx: Ctx;
  q: URLSearchParams;
  p: string[];
  source: Source;
  body: (maxBytes?: number) => Promise<unknown>;
}
type Handler = (c: Call) => Promise<unknown>;
interface Route { method: string; segs: string[]; need: Need; handler: Handler; status?: number; public?: boolean }

const routes: Route[] = [];
const R = (method: string, path: string, need: Need, handler: Handler, status?: number) => routes.push({ method, segs: path.split("/"), need, handler, status });

const uuid = z.uuid();
const strategy = z.enum(["balanced", "quality", "speed", "cost", "custom"]);
const page = (q: URLSearchParams, def = 25) => ({ page: Math.max(1, Number(q.get("page") ?? 1) || 1), pageSize: Math.min(200, Math.max(1, Number(q.get("pageSize") ?? def) || def)) });
const V: Need = { role: "viewer" }, D: Need = { role: "developer" }, A: Need = { role: "admin" };
const sc = (role: Need["role"], scope: string): Need => ({ role, scope });

/* ───── workspace / settings ───── */
R("GET", "workspace", V, ({ ctx }) => ws.getWorkspace(ctx));
R("PATCH", "workspace", A, async (c) => ws.updateWorkspace(c.ctx, parse(z.object({ name: z.string().min(1).max(80).optional(), monthlyBudgetUsd: z.number().min(0).max(1e9).nullable().optional(), redactMode: z.enum(["none", "pii", "full"]).optional(), retentionDays: z.number().int().min(1).max(3650).optional() }), await c.body())));
R("POST", "workspace/purge", A, ({ ctx }) => ws.purgeExpired(ctx));
R("GET", "workspace/usage", V, ({ ctx }) => ws.usageSummary(ctx.workspaceId));
R("GET", "workspace/security", V, async () => ws.securityInfo());
R("GET", "members", V, ({ ctx }) => ws.listMembers(ctx.workspaceId));
R("POST", "members", A, async (c) => { const b = parse(z.object({ email: z.email(), role: z.enum(ROLES) }), await c.body()); return ws.addMember(c.ctx, b.email, b.role); }, 201);
R("PATCH", "members/:id", A, async (c) => ws.setMemberRole(c.ctx, parse(uuid, c.p[0]), parse(z.object({ role: z.enum(ROLES) }), await c.body()).role));
R("DELETE", "members/:id", A, (c) => ws.removeMember(c.ctx, parse(uuid, c.p[0])));
R("POST", "bootstrap", A, ({ ctx }) => control.bootstrapWorkspace(ctx.workspaceId));
R("POST", "seed", A, async ({ ctx }) => ({ inserted: await seedDemo(ctx.workspaceId) }));
R("DELETE", "seed", A, async ({ ctx }) => ({ removed: await clearDemo(ctx.workspaceId) }));
R("GET", "activity", V, ({ ctx, source, q }) => obs.listActivity(ctx.workspaceId, source, Math.min(300, Number(q.get("limit") ?? 100) || 100)));

/* ───── observability ───── */
R("GET", "overview", sc("viewer", "metrics:read"), ({ ctx, source }) => obs.overview(ctx.workspaceId, source));
R("GET", "metrics", sc("viewer", "metrics:read"), ({ ctx, source, q }) => obs.metricsSummary(ctx.workspaceId, source, q.get("range")));
R("GET", "costs", sc("viewer", "metrics:read"), ({ ctx, source, q }) => obs.costAnalytics(ctx.workspaceId, source, q.get("range")));
R("GET", "executions", sc("viewer", "executions:read"), ({ ctx, source, q }) => obs.listExecutions(ctx.workspaceId, source, {
  q: q.get("q") ?? undefined, from: q.get("from") ?? undefined, to: q.get("to") ?? undefined, provider: q.get("provider") ?? undefined, model: q.get("model") ?? undefined, status: q.get("status") ?? undefined,
  traceId: q.get("traceId") ?? undefined, executionId: q.get("executionId") ?? undefined, app: q.get("app") ?? undefined, origin: q.get("origin") ?? undefined, sort: q.get("sort") ?? undefined, dir: q.get("dir") ?? undefined, ...page(q),
}));
R("GET", "executions/:id", sc("viewer", "executions:read"), ({ ctx, p }) => obs.getExecution(ctx.workspaceId, p[0]));

const runSchema = z.object({
  prompt: z.string().min(1).max(16_000), system: z.string().max(8000).optional(), strategy: strategy.optional(), policyId: uuid.optional(), provider: z.string().max(40).optional(), model: z.string().max(100).optional(),
  strictPin: z.boolean().optional(), app: z.string().max(80).optional(), promptVersionId: uuid.optional(), metadata: z.record(z.string(), z.unknown()).optional(), stream: z.boolean().optional(),
  maxTokens: z.number().int().min(1).max(8192).optional(), temperature: z.number().min(0).max(2).optional(), idempotencyKey: z.string().min(8).max(120).optional(),
});
R("POST", "executions", sc("developer", "executions:write"), async (c) => {
  const b = parse(runSchema, await c.body());
  const r = await runExecution(c.ctx.workspaceId, {
    ...b, appName: b.app, strategy: b.strategy, idempotencyKey: b.idempotencyKey ?? c.req.headers.get("idempotency-key") ?? undefined, traceparent: c.req.headers.get("traceparent"),
    origin: c.ctx.kind === "apikey" ? "gateway" : "console", actor: c.ctx.actor,
  });
  after(() => obs.evaluateAlerts(c.ctx.workspaceId).catch((e) => console.error("[alerts]", e.message)));
  return r;
}, 201);
R("POST", "executions/:id/scores", sc("developer", "executions:write"), async (c) => obs.recordCustomScore(c.ctx.workspaceId, c.p[0], c.ctx.actor, parse(z.object({ metric: z.string().min(1).max(60), score: z.number().min(0).max(1), reasoning: z.string().max(1000).optional() }), await c.body())), 201);

const ingestSchema = z.object({
  app: z.string().max(80).optional(), provider: z.string().min(1).max(40), model: z.string().min(1).max(100), input: z.string().max(50_000).optional(), output: z.string().max(100_000).optional(), status: z.enum(["success", "failed"]),
  inputTokens: z.number().int().min(0).max(1e7).nullish(), outputTokens: z.number().int().min(0).max(1e7).nullish(), cachedInputTokens: z.number().int().min(0).max(1e7).nullish(), latencyMs: z.number().int().min(0).max(3_600_000).nullish(), ttftMs: z.number().int().min(0).max(3_600_000).nullish(),
  costUsd: z.number().min(0).max(1e6).nullish(), errorCode: z.string().max(60).optional(), errorMessage: z.string().max(2000).optional(), traceId: z.string().length(32).optional(),
  spans: z.array(z.object({ name: z.string().min(1).max(120), durationMs: z.number().int().min(0).max(3_600_000), status: z.enum(["ok", "error"]).optional(), attributes: z.record(z.string(), z.unknown()).optional() })).max(50).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(), idempotencyKey: z.string().min(8).max(120).optional(), promptVersionId: uuid.nullish(), retryCount: z.number().int().min(0).max(20).optional(),
});
R("POST", "ingest", sc("developer", "executions:write"), async (c) => {
  const b = parse(ingestSchema, await c.body(1_000_000));
  const r = await recordExternal(c.ctx.workspaceId, { ...b, idempotencyKey: b.idempotencyKey ?? c.req.headers.get("idempotency-key") ?? undefined, actor: c.ctx.actor });
  after(() => obs.evaluateAlerts(c.ctx.workspaceId).catch((e) => console.error("[alerts]", e.message)));
  return r;
}, 201);

R("GET", "traces", sc("viewer", "executions:read"), ({ ctx, source, q }) => obs.listTraces(ctx.workspaceId, source, page(q).page, page(q).pageSize, q.get("q") ?? undefined));
R("GET", "traces/:id", sc("viewer", "executions:read"), ({ ctx, p }) => obs.getTrace(ctx.workspaceId, p[0]));
R("GET", "logs", sc("viewer", "executions:read"), ({ ctx, source, q }) => obs.listLogs(ctx.workspaceId, source, { level: q.get("level") ?? undefined, event: q.get("event") ?? undefined, provider: q.get("provider") ?? undefined, model: q.get("model") ?? undefined, traceId: q.get("traceId") ?? undefined, executionId: q.get("executionId") ?? undefined, from: q.get("from") ?? undefined, to: q.get("to") ?? undefined, q: q.get("q") ?? undefined, ...page(q, 50) }));

R("GET", "alerts", V, async ({ ctx, source, q }) => { if (source === "live") await obs.evaluateAlerts(ctx.workspaceId); return obs.listAlerts(ctx.workspaceId, source, q.get("status") ?? undefined); });
R("POST", "alerts/evaluate", D, ({ ctx }) => obs.evaluateAlerts(ctx.workspaceId));
R("POST", "alerts/:id/ack", D, ({ ctx, p }) => obs.setAlertStatus(ctx.workspaceId, parse(uuid, p[0]), ctx.actor, "acknowledged"));
R("POST", "alerts/:id/resolve", D, ({ ctx, p }) => obs.setAlertStatus(ctx.workspaceId, parse(uuid, p[0]), ctx.actor, "resolved"));
const ruleSchema = z.object({ name: z.string().min(1).max(100), kind: z.string(), threshold: z.number().positive().max(1e9), windowMinutes: z.number().int().min(5).max(10080), minSamples: z.number().int().min(1).max(10000), enabled: z.boolean() });
R("GET", "alert-rules", V, ({ ctx, source }) => obs.listAlertRules(ctx.workspaceId, source));
R("POST", "alert-rules", A, async (c) => obs.saveAlertRule(c.ctx.workspaceId, parse(ruleSchema, await c.body())), 201);
R("PUT", "alert-rules/:id", A, async (c) => obs.saveAlertRule(c.ctx.workspaceId, parse(ruleSchema, await c.body()), parse(uuid, c.p[0])));
R("DELETE", "alert-rules/:id", A, ({ ctx, p }) => obs.deleteAlertRule(ctx.workspaceId, parse(uuid, p[0])));

/* ───── providers / models / pricing ───── */
R("GET", "providers", V, async ({ ctx }) => ({ items: await control.listProviders(ctx.workspaceId) }));
R("POST", "providers", A, async (c) => { const b = (await c.body()) as Record<string, unknown>; return control.connectProvider(c.ctx.workspaceId, c.ctx.actor, b.provider, b.apiKey); }, 201);
R("POST", "providers/test", A, async (c) => control.testProvider(c.ctx.workspaceId, ((await c.body()) as Record<string, unknown>).provider));
R("DELETE", "providers", A, ({ ctx, q }) => control.disconnectProvider(ctx.workspaceId, ctx.actor, q.get("provider")));
R("GET", "models", V, ({ ctx, source }) => control.listModels(ctx.workspaceId, source));
R("GET", "catalog", V, async () => ({ items: CATALOG }));
R("GET", "pricing", V, ({ ctx, source }) => ws.listPricing(ctx.workspaceId, source));
R("POST", "pricing", A, async (c) => ws.addPrice(c.ctx.workspaceId, c.ctx.actor, parse(z.object({ provider: z.string(), model: z.string(), inputPerMtok: z.number().min(0).max(100000), outputPerMtok: z.number().min(0).max(100000), cachedInputPerMtok: z.number().min(0).max(100000).nullish(), effectiveFrom: z.string().optional(), sourceUrl: z.string().max(500).nullish(), verification: z.enum(["verified", "unverified"]), notes: z.string().max(500).nullish() }), await c.body())), 201);
R("DELETE", "pricing/:id", A, ({ ctx, p }) => ws.deletePrice(ctx.workspaceId, parse(uuid, p[0])));

/* ───── routing ───── */
const policySchema = z.object({
  name: z.string().min(1).max(80), strategy, weights: z.object({ quality: z.number().min(0).max(1), latency: z.number().min(0).max(1), cost: z.number().min(0).max(1), reliability: z.number().min(0).max(1) }).refine((w) => w.quality + w.latency + w.cost + w.reliability > 0, "at least one weight must be > 0"),
  constraints: z.object({ maxLatencyMs: z.number().int().min(100).nullish(), maxInputPricePerMtok: z.number().min(0).nullish(), allowedProviders: z.array(z.string()).nullish(), requireVerifiedPricing: z.boolean().optional() }),
  adaptive: z.boolean(), maxFallbacks: z.number().int().min(0).max(4), maxRetries: z.number().int().min(0).max(3), qualityRetry: z.object({ enabled: z.boolean(), minScore: z.number().min(0).max(1), maxRetries: z.number().int().min(0).max(2) }), isDefault: z.boolean(),
});
R("GET", "routing/policies", V, ({ ctx }) => routing.listPolicies(ctx.workspaceId));
R("POST", "routing/policies", A, async (c) => routing.savePolicy(c.ctx.workspaceId, c.ctx.actor, parse(policySchema, await c.body())), 201);
R("PUT", "routing/policies/:id", A, async (c) => routing.savePolicy(c.ctx.workspaceId, c.ctx.actor, parse(policySchema, await c.body()), parse(uuid, c.p[0])));
R("DELETE", "routing/policies/:id", A, ({ ctx, p }) => routing.deletePolicy(ctx.workspaceId, ctx.actor, parse(uuid, p[0])));
R("POST", "routing/preview", V, async (c) => routing.previewRoute(c.ctx.workspaceId, c.source, parse(z.object({ prompt: z.string().min(1).max(16_000), policyId: uuid.nullish(), strategy: strategy.nullish() }), await c.body())));
R("GET", "routing/decisions", V, ({ ctx, source, q }) => routing.listDecisions(ctx.workspaceId, source, page(q).page, page(q).pageSize));
R("GET", "routing/analytics", V, ({ ctx, source, q }) => routing.routingAnalytics(ctx.workspaceId, source, Math.min(90, Number(q.get("days") ?? 14) || 14)));
R("GET", "routing/health", V, ({ ctx, source }) => routing.providerHealth(ctx.workspaceId, source));

/* ───── datasets & evaluations ───── */
R("GET", "eval-metrics", V, async () => ({ items: METRICS }));
R("GET", "datasets", V, ({ ctx, source }) => evals.listDatasets(ctx.workspaceId, source));
R("POST", "datasets", D, async (c) => { const b = parse(z.object({ name: z.string().min(1).max(100), description: z.string().max(500).optional() }), await c.body()); return evals.createDataset(c.ctx.workspaceId, c.ctx.actor, b.name, b.description); }, 201);
R("GET", "datasets/:id", V, ({ ctx, p, q }) => evals.getDataset(ctx.workspaceId, parse(uuid, p[0]), page(q, 50).page, page(q, 50).pageSize));
R("DELETE", "datasets/:id", D, ({ ctx, p }) => evals.deleteDataset(ctx.workspaceId, ctx.actor, parse(uuid, p[0])));
R("POST", "datasets/:id/import", D, async (c) => { const b = parse(z.object({ format: z.enum(["csv", "jsonl", "json"]), content: z.string().min(1).max(5_000_000) }), await c.body(6_000_000)); return evals.importCases(c.ctx.workspaceId, parse(uuid, c.p[0]), b.format, b.content); }, 201);
const caseSchema = z.object({ input: z.string().min(1).max(20_000), expectedOutput: z.string().max(20_000).nullish(), referenceContext: z.string().max(20_000).nullish(), criteria: z.string().max(5000).nullish(), tags: z.array(z.string().max(40)).max(20).optional(), metadata: z.record(z.string(), z.unknown()).nullish() });
const norm = (b: z.infer<typeof caseSchema>) => ({ input: b.input.trim(), expectedOutput: b.expectedOutput?.trim() || null, referenceContext: b.referenceContext?.trim() || null, criteria: b.criteria?.trim() || null, tags: b.tags ?? [], metadata: b.metadata ?? null });
R("POST", "datasets/:id/cases", D, async (c) => evals.addCases(c.ctx.workspaceId, parse(uuid, c.p[0]), [norm(parse(caseSchema, await c.body()))]), 201);
R("POST", "datasets/:id/versions", D, ({ ctx, p }) => evals.snapshotVersion(ctx.workspaceId, parse(uuid, p[0])), 201);
R("PUT", "cases/:id", D, async (c) => evals.updateCase(c.ctx.workspaceId, parse(uuid, c.p[0]), norm(parse(caseSchema, await c.body()))));
R("DELETE", "cases/:id", D, ({ ctx, p }) => evals.deleteCase(ctx.workspaceId, parse(uuid, p[0])));
R("GET", "judges", V, ({ ctx, source }) => evals.listJudges(ctx.workspaceId, source));
R("POST", "judges", A, async (c) => evals.createJudge(c.ctx.workspaceId, parse(z.object({ name: z.string().min(1).max(80), provider: z.string(), model: z.string(), rubric: z.string().max(4000).optional() }), await c.body())), 201);
R("DELETE", "judges/:id", A, ({ ctx, p }) => evals.deleteJudge(ctx.workspaceId, parse(uuid, p[0])));

R("GET", "evaluations", sc("viewer", "metrics:read"), ({ ctx, source }) => evals.listRuns(ctx.workspaceId, source));
R("POST", "evaluations", sc("developer", "evaluations:write"), async (c) => {
  const b = parse(z.object({ name: z.string().min(1).max(120), datasetId: uuid, provider: z.string(), model: z.string(), judgeId: uuid.nullish(), metrics: z.array(z.string()).min(1).max(12), promptVersionId: uuid.nullish(), systemPrompt: z.string().max(8000).nullish(), concurrency: z.number().int().min(1).max(5).optional(), maxRetries: z.number().int().min(0).max(3).optional(), temperature: z.number().min(0).max(2).optional() }), await c.body());
  const run = await evals.createRun(c.ctx.workspaceId, c.ctx.actor, b);
  after(() => evals.drainJobs().catch((e) => console.error("[jobs]", e.message))); // runs after the response; never blocks the caller
  return run;
}, 202);
R("GET", "evaluations/compare", sc("viewer", "metrics:read"), ({ ctx, q }) => evals.compareRuns(ctx.workspaceId, parse(uuid, q.get("a")), parse(uuid, q.get("b"))));
R("GET", "evaluations/:id", sc("viewer", "metrics:read"), async ({ ctx, p, q, source }) => {
  const d = await evals.getRun(ctx.workspaceId, parse(uuid, p[0]), { ...page(q, 25), status: q.get("status") ?? undefined });
  if (source === "live" && (d.run.status === "queued" || d.run.status === "running")) after(() => evals.drainJobs().catch((e) => console.error("[jobs]", e.message))); // resumes abandoned runs
  return d;
});
R("GET", "evaluations/:id/export", sc("viewer", "metrics:read"), async ({ ctx, p }) => new Response(await evals.runCsv(ctx.workspaceId, parse(uuid, p[0])), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="evaluation-${p[0]}.csv"`, "cache-control": "no-store" } }));
R("POST", "evaluations/:id/cancel", D, ({ ctx, p }) => evals.cancelRun(ctx.workspaceId, parse(uuid, p[0])));

/* ───── prompts ───── */
R("GET", "prompts", V, ({ ctx, source }) => ws.listPrompts(ctx.workspaceId, source));
R("POST", "prompts", D, async (c) => ws.createPrompt(c.ctx.workspaceId, c.ctx.actor, parse(z.object({ name: z.string().min(1).max(80), description: z.string().max(300).optional(), template: z.string().min(1).max(20_000), provider: z.string().optional(), model: z.string().optional(), note: z.string().max(200).optional() }), await c.body())), 201);
R("GET", "prompts/compare", V, ({ ctx, q }) => ws.comparePromptVersions(ctx.workspaceId, parse(uuid, q.get("a")), parse(uuid, q.get("b"))));
R("POST", "prompts/test", D, async (c) => { const b = parse(z.object({ versionId: uuid, variables: z.record(z.string(), z.string().max(8000)), provider: z.string().optional(), model: z.string().optional() }), await c.body()); return ws.testPromptVersion(c.ctx, b.versionId, b.variables, b); });
R("GET", "prompts/:id", V, ({ ctx, p }) => ws.getPrompt(ctx.workspaceId, parse(uuid, p[0])));
R("POST", "prompts/:id/versions", D, async (c) => ws.addPromptVersion(c.ctx.workspaceId, c.ctx.actor, parse(uuid, c.p[0]), parse(z.object({ template: z.string().min(1).max(20_000), provider: z.string().optional(), model: z.string().optional(), note: z.string().max(200).optional() }), await c.body())), 201);

/* ───── api keys ───── */
R("GET", "keys", A, ({ ctx }) => control.listKeys(ctx.workspaceId));
R("POST", "keys", A, async (c) => { const b = (await c.body()) as Record<string, unknown>; return control.createKey(c.ctx.workspaceId, c.ctx.actor, b.name, b.scopes); }, 201);
R("POST", "keys/:id/rotate", A, ({ ctx, p }) => control.rotateKey(ctx.workspaceId, ctx.actor, parse(uuid, p[0])));
R("DELETE", "keys/:id", A, ({ ctx, p }) => control.revokeKey(ctx.workspaceId, ctx.actor, parse(uuid, p[0])));
R("DELETE", "keys", A, ({ ctx, q }) => control.revokeKey(ctx.workspaceId, ctx.actor, parse(uuid, q.get("id")))); // legacy form

/* ───── founder profile (public read) ───── */
R("PUT", "profile", A, async (c) => ({ profile: await control.upsertProfile(c.ctx.workspaceId, c.ctx.actor, (await c.body()) as Record<string, unknown>) }));
R("POST", "profile", A, async (c) => ({ profile: await control.upsertProfile(c.ctx.workspaceId, c.ctx.actor, (await c.body()) as Record<string, unknown>) }));

/* ───────────────────────── dispatcher ───────────────────────── */
export function match(method: string, segs: string[]): { route: Route; params: string[] } | "method" | null {
  let pathHit = false;
  for (const r of routes) {
    if (r.segs.length !== segs.length) continue;
    const params: string[] = [];
    if (!r.segs.every((s, i) => (s.startsWith(":") ? (params.push(decodeURIComponent(segs[i])), true) : s === segs[i]))) continue;
    pathHit = true;
    if (r.method === method) return { route: r, params };
  }
  return pathHit ? "method" : null;
}

export function sourceOf(q: URLSearchParams): Source {
  return q.get("mode") === "demo" ? "demo" : "live";
}

export async function dispatch(req: Request, segs: string[]): Promise<Response> {
  const requestId = crypto.randomUUID();
  const hdr = { "x-request-id": requestId, "cache-control": "no-store" };
  try {
    const url = new URL(req.url);
    if (segs.join("/") === "profile" && req.method === "GET") {
      const ctx = await resolveCtx(req).catch(() => null);
      const profile = ctx ? await control.getProfile(ctx.workspaceId) : null;
      return Response.json({ profile: profile ?? { ...FOUNDER_PROFILE, id: "default", updatedAt: null } }, { headers: hdr });
    }
    const m = match(req.method, segs);
    if (!m) throw new HttpError(404, `Unknown endpoint “${segs.join("/")}”.`, "not_found");
    if (m === "method") throw new HttpError(405, "Method not allowed.", "method_not_allowed");
    const ctx = await requireCtx(req, m.route.need);
    if (ctx.kind !== "apikey") rateLimit(`s:${ctx.workspaceId}:${ctx.actor}`, 900, 60_000);
    const out = await m.route.handler({ req, ctx, q: url.searchParams, p: m.params, source: sourceOf(url.searchParams), body: (max) => readJson(req, max) });
    if (out instanceof Response) return out;
    return Response.json(out, { status: m.route.status ?? 200, headers: hdr });
  } catch (err) {
    return fail(err, hdr);
  }
}

export function fail(err: unknown, hdr: Record<string, string> = {}) {
  if (err instanceof HttpError) return Response.json({ error: err.message, code: err.code, details: (err as { details?: unknown }).details }, { status: err.status, headers: { ...hdr, ...err.headers } });
  if (err instanceof ExecError) return Response.json({ error: err.message, code: err.code }, { status: err.status, headers: hdr });
  if ((err as Error)?.name === "CryptoConfigError") return Response.json({ error: (err as Error).message, code: "server_misconfigured" }, { status: 503, headers: hdr });
  console.error("[api/v1]", err instanceof Error ? `${err.name}: ${err.message}` : err);
  return Response.json({ error: "Internal server error", code: "internal_error", requestId: hdr["x-request-id"] }, { status: 500, headers: hdr });
}
