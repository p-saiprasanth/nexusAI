import { CATALOG, PROVIDERS, type CatalogModel, type ProviderId } from "./catalog";

export const STRATEGIES = ["balanced", "quality", "speed", "cost"] as const;
export type Strategy = (typeof STRATEGIES)[number];
export const isStrategy = (v: unknown): v is Strategy => typeof v === "string" && (STRATEGIES as readonly string[]).includes(v);

export interface Candidate {
  provider: ProviderId;
  model: string;
  score: number;
}

function score(m: CatalogModel, strategy: Strategy): number {
  const speed = m.speedTier * 20;
  const cost = (6 - m.costTier) * 20;
  switch (strategy) {
    case "quality":
      return m.qualityScore;
    case "speed":
      return speed + m.qualityScore / 100;
    case "cost":
      return cost + m.qualityScore / 100;
    default:
      return Math.round((m.qualityScore * 0.5 + speed * 0.25 + cost * 0.25) * 10) / 10;
  }
}

/** Ranks catalog models for the given providers (best first). Optionally pins a model to the top. */
export function rankModels(
  strategy: Strategy,
  providers: readonly ProviderId[],
  pinned?: { provider: string; model: string } | null,
): Candidate[] {
  const ranked = CATALOG.filter((m) => providers.includes(m.provider))
    .map((m) => ({ provider: m.provider, model: m.model, score: Math.round(score(m, strategy) * 10) / 10 }))
    .sort((a, b) => b.score - a.score);
  if (pinned) {
    const i = ranked.findIndex((c) => c.provider === pinned.provider && c.model === pinned.model);
    if (i > 0) ranked.unshift(...ranked.splice(i, 1));
  }
  return ranked;
}

export function explain(strategy: Strategy, selected: { provider: string; model: string }, pinned = false): string {
  const label = PROVIDERS[selected.provider as ProviderId]?.label ?? selected.provider;
  if (pinned) return `Model pinned by the caller: ${selected.model} (${label}). Remaining candidates kept as fallbacks.`;
  const why: Record<Strategy, string> = {
    quality: "highest internal quality rating among connected providers",
    speed: "fastest speed tier among connected providers",
    cost: "lowest relative cost tier (price-agnostic; prices are unverified)",
    balanced: "best weighted blend of quality (50%), speed (25%) and cost tier (25%)",
  };
  return `${selected.model} via ${label} – ${why[strategy]}.`;
}
