/**
 * Supported provider / model combinations.
 *
 * NOTE: no prices live here on purpose. Provider pricing changes frequently and is
 * not verified, so cost analytics stay `null` until a verified price is stored.
 * `qualityScore` is an internal 0–100 editorial rating (not a public benchmark);
 * `costTier` / `speedTier` are relative 1–5 hints used only by the router.
 */
export type ProviderId = "openai" | "anthropic" | "gemini" | "mistral" | "deepseek" | "groq";

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  protocol: "openai" | "anthropic";
  baseUrl: string;
}

export interface CatalogModel {
  provider: ProviderId;
  model: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  qualityScore: number;
  costTier: 1 | 2 | 3 | 4 | 5; // 1 = cheapest
  speedTier: 1 | 2 | 3 | 4 | 5; // 5 = fastest
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  openai: { id: "openai", label: "OpenAI", protocol: "openai", baseUrl: "https://api.openai.com/v1" },
  anthropic: { id: "anthropic", label: "Anthropic", protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1" },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    protocol: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  mistral: { id: "mistral", label: "Mistral", protocol: "openai", baseUrl: "https://api.mistral.ai/v1" },
  deepseek: { id: "deepseek", label: "DeepSeek", protocol: "openai", baseUrl: "https://api.deepseek.com" },
  groq: { id: "groq", label: "Groq", protocol: "openai", baseUrl: "https://api.groq.com/openai/v1" },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export const CATALOG: CatalogModel[] = [
  { provider: "openai", model: "gpt-4o-mini", displayName: "GPT-4o mini", contextWindow: 128000, maxOutputTokens: 16384, qualityScore: 78, costTier: 1, speedTier: 4 },
  { provider: "anthropic", model: "claude-sonnet-4-5", displayName: "Claude Sonnet 4.5", contextWindow: 200000, maxOutputTokens: 64000, qualityScore: 93, costTier: 4, speedTier: 3 },
  { provider: "gemini", model: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash", contextWindow: 1048576, maxOutputTokens: 65536, qualityScore: 86, costTier: 1, speedTier: 5 },
  { provider: "mistral", model: "mistral-small-latest", displayName: "Mistral Small", contextWindow: 128000, maxOutputTokens: 8192, qualityScore: 74, costTier: 1, speedTier: 4 },
  { provider: "deepseek", model: "deepseek-chat", displayName: "DeepSeek Chat", contextWindow: 128000, maxOutputTokens: 8192, qualityScore: 82, costTier: 1, speedTier: 3 },
  { provider: "groq", model: "llama-3.3-70b-versatile", displayName: "Llama 3.3 70B (Groq)", contextWindow: 131072, maxOutputTokens: 32768, qualityScore: 80, costTier: 1, speedTier: 5 },
];

export const isProviderId = (v: unknown): v is ProviderId => typeof v === "string" && v in PROVIDERS;
export const findModel = (provider: string, model: string) =>
  CATALOG.find((m) => m.provider === provider && m.model === model);

/** Capability flags as configured in NexusAI's catalog. They are conservative and should be verified against provider docs. */
export const capabilitiesOf = (m: CatalogModel): Record<string, boolean> => ({
  streaming: true,
  tools: true,
  jsonOutput: true,
  vision: m.provider === "openai" || m.provider === "anthropic" || m.provider === "gemini",
});
