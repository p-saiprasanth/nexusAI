/**
 * Pricing engine. Cost is NEVER fabricated:
 *   verified     → real number, kind "estimated" (tokens × verified rate) or "provider_reported"
 *   illustrative → only returned when the caller explicitly opts in (demo data), kind "illustrative"
 *   unverified / missing → null, kind "unknown"
 *
 * Cost = uncachedInput × inRate + cachedInput × cachedRate(or inRate) + output × outRate   (rates are per 1M tokens)
 */
export type Verification = "verified" | "illustrative" | "unverified";
export type CostKind = "estimated" | "provider_reported" | "illustrative" | "unknown";

export interface Price {
  inputPerMtok: number;
  outputPerMtok: number;
  cachedInputPerMtok?: number | null;
  verification: Verification;
  currency?: string;
}

export interface Usage {
  inputTokens: number | null | undefined;
  outputTokens: number | null | undefined;
  cachedInputTokens?: number | null;
}

export interface CostResult {
  costUsd: number | null;
  kind: CostKind;
}

export function computeCost(usage: Usage, price: Price | null | undefined, opts: { allowIllustrative?: boolean } = {}): CostResult {
  if (!price) return { costUsd: null, kind: "unknown" };
  if ((price.currency ?? "USD") !== "USD") return { costUsd: null, kind: "unknown" };
  const usable = price.verification === "verified" || (price.verification === "illustrative" && opts.allowIllustrative);
  if (!usable) return { costUsd: null, kind: "unknown" };
  if (usage.inputTokens == null || usage.outputTokens == null) return { costUsd: null, kind: "unknown" };
  const cached = Math.min(Math.max(usage.cachedInputTokens ?? 0, 0), usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  const cachedRate = price.cachedInputPerMtok ?? price.inputPerMtok;
  const usd = (uncached * price.inputPerMtok + cached * cachedRate + usage.outputTokens * price.outputPerMtok) / 1_000_000;
  return { costUsd: usd, kind: price.verification === "verified" ? "estimated" : "illustrative" };
}

/** Formats a cost for numeric(14,8) columns. */
export const costToDb = (c: number | null) => (c == null ? null : c.toFixed(8));

/** Picks the price row effective at `at` (latest effectiveFrom <= at). Rows must be for one provider/model. */
export function pickEffective<T extends { effectiveFrom: Date }>(rows: T[], at: Date): T | null {
  let best: T | null = null;
  for (const r of rows) if (r.effectiveFrom <= at && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  return best;
}

export const formatUsd = (v: number | null | undefined) =>
  v == null ? "—" : v === 0 ? "$0" : v < 0.01 ? `$${v.toFixed(6)}` : `$${v.toFixed(v < 1 ? 4 : 2)}`;
