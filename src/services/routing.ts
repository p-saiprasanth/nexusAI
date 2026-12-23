/** Routing service: policies, candidate loading from measured history, previews, provider health, analytics. */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { CATALOG, PROVIDER_IDS, PROVIDERS, type ProviderId } from "@/catalog";
import { db } from "@/db";
import {
  nxActivity, nxEvalResults, nxEvalRuns, nxExecutionAttempts, nxExecutions, nxModelPricing, nxProviderHealth, nxProviders, nxRoutingDecisions, nxRoutingPolicies,
  type PolicyConstraints, type PolicyWeights, type Source,
} from "@/db/schema";
import { classifyQuery } from "@/engine/classify";
import { pickEffective } from "@/engine/cost";
import { STRATEGY_WEIGHTS, circuitView, explainDecision, rankCandidates, type CandidateInput, type ScoredCandidate } from "@/engine/scoring";
import { HttpError } from "@/lib/http";

export type PolicyRow = typeof nxRoutingPolicies.$inferSelect;
export type PolicyLike = Pick<PolicyRow, "strategy" | "weights" | "constraints" | "adaptive" | "maxFallbacks" | "maxRetries" | "qualityRetry"> & { id: string | null; name: string };

export const BUILTIN_POLICY: PolicyLike = {
  id: null, name: "Built-in balanced", strategy: "balanced", weights: STRATEGY_WEIGHTS.balanced, constraints: {}, adaptive: true,
  maxFallbacks: 2, maxRetries: 1, qualityRetry: { enabled: false, minScore: 0.6, maxRetries: 1 },
};

export function policyForStrategy(strategy: "balanced" | "quality" | "speed" | "cost", base: PolicyLike = BUILTIN_POLICY): PolicyLike {
  return { ...base, id: null, name: `Strategy: ${strategy}`, strategy, weights: STRATEGY_WEIGHTS[strategy] };
}

export async function resolvePolicy(project: string, opts: { policyId?: string | null; strategy?: string | null }): Promise<PolicyLike> {
  if (opts.policyId) {
    const [p] = await db.select().from(nxRoutingPolicies).where(and(eq(nxRoutingPolicies.project, project), eq(nxRoutingPolicies.id, opts.policyId)));
    if (!p) throw new HttpError(404, "Routing policy not found.", "not_found");
    return p;
  }
  const [def] = await db.select().from(nxRoutingPolicies).where(and(eq(nxRoutingPolicies.project, project), eq(nxRoutingPolicies.isDefault, true))).limit(1);
  if (opts.strategy && opts.strategy !== "custom" && opts.strategy in STRATEGY_WEIGHTS) return policyForStrategy(opts.strategy as keyof typeof STRATEGY_WEIGHTS, def ?? BUILTIN_POLICY);
  return def ?? BUILTIN_POLICY;
}

export async function getPrice(project: string, provider: string, model: string, source: Source, at = new Date()) {
  const rows = await db.select().from(nxModelPricing).where(and(eq(nxModelPricing.project, project), eq(nxModelPricing.provider, provider), eq(nxModelPricing.model, model), eq(nxModelPricing.source, source)));
  const row = pickEffective(rows, at);
  return row ? { inputPerMtok: Number(row.inputPerMtok), outputPerMtok: Number(row.outputPerMtok), cachedInputPerMtok: row.cachedInputPerMtok == null ? null : Number(row.cachedInputPerMtok), verification: row.verification as "verified" | "illustrative" | "unverified", currency: row.currency } : null;
}

/** Builds scored-candidate inputs from REAL history (attempts, eval results, pricing, circuit state). 4 queries total. */
export async function loadCandidates(project: string, source: Source, providers: readonly string[]): Promise<CandidateInput[]> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const catalog = CATALOG.filter((m) => providers.includes(m.provider));
  if (!catalog.length) return [];
  const a = nxExecutionAttempts;
  const [stats, evals, prices, health] = await Promise.all([
    db.select({
      provider: a.provider, model: a.model,
      n: sql<number>`count(*)::int`,
      successes: sql<number>`(count(*) filter (where ${a.status} = 'success'))::int`,
      p50: sql<number | null>`(percentile_cont(0.5) within group (order by ${a.latencyMs}) filter (where ${a.status} = 'success'))::float`,
    }).from(a).where(and(eq(a.project, project), eq(a.source, source), gte(a.createdAt, since))).groupBy(a.provider, a.model),
    db.select({
      provider: nxEvalRuns.targetProvider, model: nxEvalRuns.targetModel,
      avg: sql<number>`avg(${nxEvalResults.overallScore})::float`, n: sql<number>`count(*)::int`,
    }).from(nxEvalResults).innerJoin(nxEvalRuns, eq(nxEvalRuns.id, nxEvalResults.runId))
      .where(and(eq(nxEvalResults.project, project), eq(nxEvalResults.source, source), sql`${nxEvalResults.overallScore} is not null`)).groupBy(nxEvalRuns.targetProvider, nxEvalRuns.targetModel),
    db.select().from(nxModelPricing).where(and(eq(nxModelPricing.project, project), eq(nxModelPricing.source, source), eq(nxModelPricing.verification, "verified"))),
    db.select().from(nxProviderHealth).where(eq(nxProviderHealth.project, project)),
  ]);
  const key = (p: string, m: string) => `${p}/${m}`;
  const st = new Map(stats.map((s) => [key(s.provider, s.model), s]));
  const ev = new Map(evals.map((s) => [key(s.provider, s.model), s]));
  const hl = new Map(health.map((h) => [h.provider, h]));
  const now = new Date();
  return catalog.map((m) => {
    const s = st.get(key(m.provider, m.model));
    const e = ev.get(key(m.provider, m.model));
    const price = pickEffective(prices.filter((p) => p.provider === m.provider && p.model === m.model), now);
    const h = hl.get(m.provider);
    return {
      provider: m.provider, model: m.model, contextWindow: m.contextWindow, qualityPrior: m.qualityScore, speedTier: m.speedTier, costTier: m.costTier,
      price: price ? { inputPerMtok: Number(price.inputPerMtok), outputPerMtok: Number(price.outputPerMtok) } : null,
      evalScore: e ? { avg: e.avg, n: e.n } : null,
      observed: { n: s?.n ?? 0, successes: s?.successes ?? 0, p50LatencyMs: s?.p50 ?? null },
      circuit: circuitView(h ? { state: h.state as "closed" | "open" | "half_open", consecutiveFailures: h.consecutiveFailures, openedAt: h.openedAt } : null, now),
    };
  });
}

export async function connectedProviders(project: string): Promise<ProviderId[]> {
  const rows = await db.select({ p: nxProviders.provider }).from(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.status, "connected")));
  return rows.map((r) => r.p as ProviderId);
}

export interface RouteInput { prompt: string; policy: PolicyLike; providers: readonly string[]; source: Source; contextTokens?: number }

export async function planRoute(project: string, input: RouteInput) {
  const cls = classifyQuery(input.prompt, undefined, input.contextTokens ?? 0);
  const cands = await loadCandidates(project, input.source, input.providers);
  const ranked = rankCandidates(cands, cls, { weights: input.policy.weights, constraints: input.policy.constraints, adaptive: input.policy.adaptive });
  const eligible = ranked.filter((c) => !c.excluded);
  return { classification: cls, ranked, eligible, reason: explainDecision(eligible[0], input.policy.strategy, input.policy.adaptive, eligible[1]), candidateInputs: cands };
}

/** Dry-run used by the "Model selection" page. Never calls a provider. */
export async function previewRoute(project: string, mode: Source, body: { prompt: string; policyId?: string | null; strategy?: string | null }) {
  const policy = await resolvePolicy(project, body);
  const providers = mode === "live" ? await connectedProviders(project) : PROVIDER_IDS;
  if (!providers.length) throw new HttpError(409, "No provider is connected. Connect one under Models → Provider connections.", "no_provider");
  const plan = await planRoute(project, { prompt: body.prompt, policy, providers, source: mode });
  return { mode, policy: { id: policy.id, name: policy.name, strategy: policy.strategy, weights: policy.weights, adaptive: policy.adaptive }, classification: plan.classification, selected: plan.eligible[0] ?? null, candidates: plan.ranked, reason: plan.reason };
}

/* ───────── policies CRUD ───────── */
export async function listPolicies(project: string) {
  return { items: await db.select().from(nxRoutingPolicies).where(eq(nxRoutingPolicies.project, project)).orderBy(desc(nxRoutingPolicies.isDefault), nxRoutingPolicies.name), builtin: BUILTIN_POLICY, strategyWeights: STRATEGY_WEIGHTS };
}

export interface PolicyInput { name: string; strategy: string; weights: PolicyWeights; constraints: PolicyConstraints; adaptive: boolean; maxFallbacks: number; maxRetries: number; qualityRetry: { enabled: boolean; minScore: number; maxRetries: number }; isDefault: boolean }

export async function savePolicy(project: string, actor: string, input: PolicyInput, id?: string) {
  return db.transaction(async (tx) => {
    if (input.isDefault) await tx.update(nxRoutingPolicies).set({ isDefault: false }).where(eq(nxRoutingPolicies.project, project));
    const values = { ...input, project, source: "live" as const };
    let row;
    if (id) {
      [row] = await tx.update(nxRoutingPolicies).set(values).where(and(eq(nxRoutingPolicies.project, project), eq(nxRoutingPolicies.id, id))).returning();
      if (!row) throw new HttpError(404, "Routing policy not found.", "not_found");
    } else {
      try { [row] = await tx.insert(nxRoutingPolicies).values(values).returning(); } catch (e) {
        if ((e as { code?: string; cause?: { code?: string } }).cause?.code === "23505" || (e as { code?: string }).code === "23505") throw new HttpError(409, "A policy with that name already exists.", "conflict");
        throw e;
      }
    }
    await tx.insert(nxActivity).values({ project, type: "routing.policy_saved", actor, message: `Routing policy “${row.name}” ${id ? "updated" : "created"} (${row.strategy}${row.adaptive ? ", adaptive" : ""}).`, source: "live" });
    return row;
  });
}

export async function deletePolicy(project: string, actor: string, id: string) {
  const r = await db.delete(nxRoutingPolicies).where(and(eq(nxRoutingPolicies.project, project), eq(nxRoutingPolicies.id, id))).returning({ name: nxRoutingPolicies.name });
  if (!r.length) throw new HttpError(404, "Routing policy not found.", "not_found");
  await db.insert(nxActivity).values({ project, type: "routing.policy_deleted", actor, message: `Routing policy “${r[0].name}” deleted.`, source: "live" });
  return { deleted: true };
}

/* ───────── provider health & circuit breaker persistence ───────── */
export async function recordProviderOutcome(project: string, provider: string, ok: boolean, error: string | null, next: { state: string; consecutiveFailures: number; openedAt: Date | null }) {
  const now = new Date();
  const set = { state: next.state, consecutiveFailures: next.consecutiveFailures, openedAt: next.openedAt, updatedAt: now, ...(ok ? { lastSuccessAt: now } : { lastFailureAt: now, lastError: error?.slice(0, 300) ?? null }) };
  await db.insert(nxProviderHealth).values({ project, provider, ...set }).onConflictDoUpdate({ target: [nxProviderHealth.project, nxProviderHealth.provider], set });
}

export async function providerHealth(project: string, source: Source) {
  const since = new Date(Date.now() - 24 * 3_600_000);
  const a = nxExecutionAttempts;
  const [rows, health, connected] = await Promise.all([
    db.select({
      provider: a.provider, n: sql<number>`count(*)::int`, ok: sql<number>`(count(*) filter (where ${a.status} = 'success'))::int`,
      p50: sql<number | null>`(percentile_cont(0.5) within group (order by ${a.latencyMs}) filter (where ${a.status} = 'success'))::float`,
      p95: sql<number | null>`(percentile_cont(0.95) within group (order by ${a.latencyMs}) filter (where ${a.status} = 'success'))::float`,
      lastError: sql<string | null>`(array_agg(${a.errorMessage} order by ${a.createdAt} desc) filter (where ${a.status} <> 'success'))[1]`,
    }).from(a).where(and(eq(a.project, project), eq(a.source, source), gte(a.createdAt, since))).groupBy(a.provider),
    db.select().from(nxProviderHealth).where(eq(nxProviderHealth.project, project)),
    db.select({ provider: nxProviders.provider, lastTestOk: nxProviders.lastTestOk, lastTestedAt: nxProviders.lastTestedAt, lastTestMessage: nxProviders.lastTestMessage }).from(nxProviders).where(eq(nxProviders.project, project)),
  ]);
  const hm = new Map(health.map((h) => [h.provider, h]));
  const cm = new Map(connected.map((c) => [c.provider, c]));
  const rm = new Map(rows.map((r) => [r.provider, r]));
  return {
    items: PROVIDER_IDS.map((id) => {
      const r = rm.get(id), h = hm.get(id), c = cm.get(id);
      return {
        provider: id, label: PROVIDERS[id].label, connected: !!c,
        circuit: source === "live" ? circuitView(h ? { state: h.state as "closed" | "open" | "half_open", consecutiveFailures: h.consecutiveFailures, openedAt: h.openedAt } : null) : "closed",
        attempts24h: r?.n ?? 0, successRate24h: r?.n ? r.ok / r.n : null, p50Ms: r?.p50 ?? null, p95Ms: r?.p95 ?? null,
        lastError: r?.lastError ?? h?.lastError ?? null, lastSuccessAt: h?.lastSuccessAt ?? null, lastFailureAt: h?.lastFailureAt ?? null,
        connectionTest: c ? { ok: c.lastTestOk, at: c.lastTestedAt, message: c.lastTestMessage } : null,
      };
    }).filter((p) => p.connected || p.attempts24h > 0),
  };
}

/* ───────── analytics (all from nx_routing_decisions / executions) ───────── */
export async function routingAnalytics(project: string, source: Source, days: number) {
  const since = new Date(Date.now() - days * 86_400_000);
  const d = nxRoutingDecisions, e = nxExecutions;
  const base = and(eq(d.project, project), eq(d.source, source), gte(d.createdAt, since));
  const [byStrategy, bySelected, savings, fallback, bounds] = await Promise.all([
    db.select({ strategy: d.strategy, n: sql<number>`count(*)::int`, success: sql<number>`(count(*) filter (where ${e.status} = 'success'))::int`, avgLatency: sql<number | null>`avg(${e.latencyMs})::float`, adaptive: sql<number>`(count(*) filter (where ${d.adaptive}))::int` })
      .from(d).innerJoin(e, eq(e.id, d.executionId)).where(base).groupBy(d.strategy),
    db.select({ provider: d.selectedProvider, model: d.selectedModel, n: sql<number>`count(*)::int`, avgLatency: sql<number | null>`avg(${e.latencyMs})::float`, success: sql<number>`(count(*) filter (where ${e.status} = 'success'))::int` })
      .from(d).innerJoin(e, eq(e.id, d.executionId)).where(base).groupBy(d.selectedProvider, d.selectedModel).orderBy(desc(sql`count(*)`)),
    db.select({
      n: sql<number>`count(*)::int`,
      baseline: sql<number | null>`sum(${d.baselineCostUsd})::float`, actual: sql<number | null>`sum(${e.costUsd})::float`,
    }).from(d).innerJoin(e, eq(e.id, d.executionId)).where(and(base, sql`${d.baselineCostUsd} is not null`, sql`${e.costUsd} is not null`, eq(e.status, "success"))),
    db.select({ total: sql<number>`count(*)::int`, fallbacks: sql<number>`(count(*) filter (where ${e.fallbackUsed}))::int`, retries: sql<number>`coalesce(sum(${e.retryCount}),0)::int` }).from(e).where(and(eq(e.project, project), eq(e.source, source), gte(e.createdAt, since))),
    db.select({ n: sql<number>`count(*)::int` }).from(d).where(base),
  ]);
  const sv = savings[0];
  return {
    days, decisions: bounds[0]?.n ?? 0, byStrategy, bySelected, fallback: fallback[0],
    savings: {
      baselineDefinition: "Baseline = the highest-rated eligible model with verified pricing, charged for the same actual token counts as the routed call.",
      comparableExecutions: sv?.n ?? 0, baselineUsd: sv?.baseline ?? null, actualUsd: sv?.actual ?? null,
      savedUsd: sv?.baseline != null && sv?.actual != null ? sv.baseline - sv.actual : null,
    },
  };
}

export async function listDecisions(project: string, source: Source, page: number, pageSize: number) {
  const d = nxRoutingDecisions, e = nxExecutions;
  const [items, [{ n }]] = await Promise.all([
    db.select({
      id: d.id, executionId: d.executionId, traceId: e.traceId, strategy: d.strategy, taskType: d.taskType, adaptive: d.adaptive, provider: d.selectedProvider, model: d.selectedModel, reason: d.reason, candidates: d.candidates,
      estimatedCostUsd: d.estimatedCostUsd, createdAt: d.createdAt, status: e.status, fallbackUsed: e.fallbackUsed, latencyMs: e.latencyMs,
    }).from(d).innerJoin(e, eq(e.id, d.executionId)).where(and(eq(d.project, project), eq(d.source, source))).orderBy(desc(d.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(d).where(and(eq(d.project, project), eq(d.source, source))),
  ]);
  return { items, page, pageSize, total: n };
}

export type { ScoredCandidate };
