/**
 * Transparent weighted-ranking router. This is a deterministic formula, not machine learning.
 *
 *   total = Σ weight_i × score_i        (weights normalised to sum 1; every score in 0..1)
 *   quality     = prior rating, blended with measured evaluation scores when `adaptive` and data exists
 *   latency     = 1 − clamp(p50 / 5000ms)  (measured p50 when n ≥ 5 and adaptive, else a tier prior)
 *   cost        = cheapest / this (verified prices only; tier prior for all candidates otherwise)
 *   reliability = (successes + 1) / (attempts + 2)  (Laplace smoothed, adaptive only)
 */
import type { PolicyConstraints, PolicyWeights } from "@/db/schema";

export const STRATEGY_WEIGHTS: Record<"balanced" | "quality" | "speed" | "cost", PolicyWeights> = {
  balanced: { quality: 0.4, latency: 0.2, cost: 0.25, reliability: 0.15 },
  quality: { quality: 0.7, latency: 0.05, cost: 0.05, reliability: 0.2 },
  speed: { quality: 0.1, latency: 0.7, cost: 0.05, reliability: 0.15 },
  cost: { quality: 0.1, latency: 0.05, cost: 0.75, reliability: 0.1 },
};

export interface CandidateInput {
  provider: string;
  model: string;
  contextWindow: number;
  qualityPrior: number; // 0..100 internal editorial rating
  speedTier: number; // 1..5
  costTier: number; // 1..5 (1 cheapest)
  price: { inputPerMtok: number; outputPerMtok: number } | null; // verified only
  evalScore: { avg: number; n: number } | null; // 0..1, task-specific else global
  observed: { n: number; successes: number; p50LatencyMs: number | null };
  circuit: "closed" | "open" | "half_open";
}

export interface RouteRequest {
  estInputTokens: number;
  estOutputTokens: number;
  taskType: string;
}

export interface RouteConfig {
  weights: PolicyWeights;
  constraints: PolicyConstraints;
  adaptive: boolean;
}

export interface ScoredCandidate {
  provider: string;
  model: string;
  score: number;
  breakdown: Record<string, number | string | null>;
  excluded?: string;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const TIER_MS: Record<number, number> = { 5: 400, 4: 700, 3: 1100, 2: 1800, 1: 3000 };
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function normaliseWeights(w: PolicyWeights): PolicyWeights {
  const sum = w.quality + w.latency + w.cost + w.reliability;
  if (!(sum > 0)) return STRATEGY_WEIGHTS.balanced;
  return { quality: w.quality / sum, latency: w.latency / sum, cost: w.cost / sum, reliability: w.reliability / sum };
}

export function estimateRequestCost(price: { inputPerMtok: number; outputPerMtok: number } | null, req: RouteRequest): number | null {
  return price ? (req.estInputTokens * price.inputPerMtok + req.estOutputTokens * price.outputPerMtok) / 1_000_000 : null;
}

export function rankCandidates(cands: CandidateInput[], req: RouteRequest, cfg: RouteConfig): ScoredCandidate[] {
  const w = normaliseWeights(cfg.weights);
  const c = cfg.constraints;
  const eligible: CandidateInput[] = [];
  const excluded: ScoredCandidate[] = [];
  const latencyOf = (m: CandidateInput) => (cfg.adaptive && m.observed.n >= 5 && m.observed.p50LatencyMs != null ? m.observed.p50LatencyMs : TIER_MS[m.speedTier] ?? 1500);

  for (const m of cands) {
    let why: string | undefined;
    if (m.contextWindow < req.estInputTokens + req.estOutputTokens) why = `context window ${m.contextWindow} < required ~${req.estInputTokens + req.estOutputTokens}`;
    else if (c.allowedProviders?.length && !c.allowedProviders.includes(m.provider)) why = "provider not allowed by policy";
    else if (c.maxLatencyMs != null && latencyOf(m) > c.maxLatencyMs) why = `expected latency ${Math.round(latencyOf(m))}ms > ${c.maxLatencyMs}ms`;
    else if (c.requireVerifiedPricing && !m.price) why = "no verified pricing (policy requires it)";
    else if (c.maxInputPricePerMtok != null && m.price && m.price.inputPerMtok > c.maxInputPricePerMtok) why = `input price above $${c.maxInputPricePerMtok}/Mtok`;
    if (why) excluded.push({ provider: m.provider, model: m.model, score: 0, breakdown: {}, excluded: why });
    else eligible.push(m);
  }

  // Circuit breaker: skip open circuits unless that would leave nothing to try.
  const healthy = eligible.filter((m) => m.circuit !== "open");
  const pool = healthy.length ? healthy : eligible;
  for (const m of eligible) {
    if (pool !== eligible && !pool.includes(m)) excluded.push({ provider: m.provider, model: m.model, score: 0, breakdown: {}, excluded: "circuit breaker open for provider" });
  }

  const priced = pool.filter((m) => m.price);
  const useRealCost = priced.length === pool.length && pool.length > 0;
  const costs = pool.map((m) => estimateRequestCost(m.price, req));
  const minCost = useRealCost ? Math.min(...(costs as number[]).filter((x) => x > 0), Infinity) : null;

  const scored = pool.map((m, i) => {
    let quality = m.qualityPrior / 100;
    let qualityBasis = "prior rating";
    if (cfg.adaptive && m.evalScore && m.evalScore.n >= 3) {
      const wObs = Math.min(1, m.evalScore.n / 10) * 0.7;
      quality = wObs * m.evalScore.avg + (1 - wObs) * quality;
      qualityBasis = `blend: ${Math.round(wObs * 100)}% measured eval (n=${m.evalScore.n})`;
    }
    const ms = latencyOf(m);
    const latencyBasis = cfg.adaptive && m.observed.n >= 5 && m.observed.p50LatencyMs != null ? `measured p50 (n=${m.observed.n})` : "tier prior";
    const latency = 1 - clamp(ms / 5000);
    let cost: number;
    let costBasis: string;
    const est = costs[i];
    if (useRealCost && est != null) {
      cost = est <= 0 || !minCost || !isFinite(minCost) ? 1 : clamp(minCost / est);
      costBasis = "verified pricing";
    } else {
      cost = (6 - m.costTier) / 5;
      costBasis = "relative tier (pricing not verified for all candidates)";
    }
    const reliability = cfg.adaptive ? (m.observed.successes + 1) / (m.observed.n + 2) : 1;
    const total = w.quality * quality + w.latency * latency + w.cost * cost + w.reliability * reliability;
    return {
      provider: m.provider,
      model: m.model,
      score: r3(total),
      breakdown: {
        quality: r3(quality), latency: r3(latency), cost: r3(cost), reliability: r3(reliability),
        expectedLatencyMs: Math.round(ms), estCostUsd: est == null ? null : Number(est.toFixed(8)),
        qualityBasis, latencyBasis, costBasis,
        reliabilityBasis: cfg.adaptive ? `observed ${m.observed.successes}/${m.observed.n}` : "adaptive off",
      },
    } as ScoredCandidate;
  });
  scored.sort((a, b) => b.score - a.score || a.model.localeCompare(b.model));
  return [...scored, ...excluded];
}

export function explainDecision(top: ScoredCandidate | undefined, strategy: string, adaptive: boolean, runnerUp?: ScoredCandidate): string {
  if (!top) return "No eligible model satisfied the policy constraints.";
  const b = top.breakdown;
  const parts = [`${top.model} ranked first under "${strategy}" (score ${top.score}`];
  if (runnerUp && !runnerUp.excluded) parts.push(`, +${r3(top.score - runnerUp.score)} over ${runnerUp.model}`);
  parts.push(`): quality ${b.quality} [${b.qualityBasis}], latency ${b.latency} [${b.latencyBasis}], cost ${b.cost} [${b.costBasis}], reliability ${b.reliability} [${b.reliabilityBasis}].`);
  parts.push(adaptive ? " Adaptive mode: measured history is used where enough samples exist." : " Adaptive mode off: static priors only.");
  return parts.join("");
}

/** Circuit-breaker state machine (pure). */
export interface CircuitState { state: "closed" | "open" | "half_open"; consecutiveFailures: number; openedAt: Date | null }
export const CIRCUIT = { failureThreshold: 3, cooldownMs: 60_000 };

export function circuitView(s: CircuitState | null, now = new Date()): "closed" | "open" | "half_open" {
  if (!s) return "closed";
  if (s.state === "open" && s.openedAt && now.getTime() - s.openedAt.getTime() >= CIRCUIT.cooldownMs) return "half_open";
  return s.state;
}

export function circuitNext(s: CircuitState | null, ok: boolean, now = new Date()): CircuitState {
  const cur = s ?? { state: "closed" as const, consecutiveFailures: 0, openedAt: null };
  if (ok) return { state: "closed", consecutiveFailures: 0, openedAt: null };
  const failures = cur.consecutiveFailures + 1;
  if (circuitView(cur, now) === "half_open" || failures >= CIRCUIT.failureThreshold) return { state: "open", consecutiveFailures: failures, openedAt: now };
  return { state: cur.state, consecutiveFailures: failures, openedAt: cur.openedAt };
}

/** Exponential backoff with full-jitter cap. `rand` is injectable for tests. */
export function backoffMs(attempt: number, base = 250, cap = 4000, rand: () => number = Math.random) {
  return Math.round(Math.min(cap, base * 2 ** attempt) * (0.5 + rand() / 2));
}
