/**
 * Provider adapter layer. All providers are reached through two wire protocols
 * (OpenAI-compatible chat completions, Anthropic Messages). Errors are normalised so the
 * router can tell transport failures (retry / fallback) from caller mistakes (do not retry).
 */
import { PROVIDERS, type ProviderId } from "@/catalog";
import { scrubSecrets } from "@/engine/redact";

export type ProviderErrorCode = "auth" | "rate_limit" | "timeout" | "server" | "bad_request" | "malformed" | "network" | "unknown";

export class ProviderError extends Error {
  constructor(
    public code: ProviderErrorCode,
    message: string,
    public status?: number,
    public retryAfterMs?: number,
  ) {
    super(message);
  }
  /** Transport-level problems that a retry or a different provider may fix. */
  get retryable() {
    return this.code === "rate_limit" || this.code === "timeout" || this.code === "server" || this.code === "network" || this.code === "malformed";
  }
  /** Failures that say something about provider health (not about our credentials or the request). */
  get countsAgainstHealth() {
    return this.code !== "bad_request" && this.code !== "auth";
  }
}

export function normalizeHttpError(status: number, body: string, apiKey: string, retryAfter?: string | null): ProviderError {
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch { /* keep raw body */ }
  const clean = scrubSecrets(String(msg).split(apiKey).join("[redacted]")).slice(0, 300);
  const text = `HTTP ${status}: ${clean}`;
  const ra = retryAfter && !Number.isNaN(Number(retryAfter)) ? Number(retryAfter) * 1000 : undefined;
  if (status === 401 || status === 403) return new ProviderError("auth", text, status);
  if (status === 429) return new ProviderError("rate_limit", text, status, ra);
  if (status === 408 || status === 504) return new ProviderError("timeout", text, status);
  if (status >= 500) return new ProviderError("server", text, status);
  if (status >= 400) return new ProviderError("bad_request", text, status);
  return new ProviderError("unknown", text, status);
}

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }
export interface ProviderReply {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  ttftMs: number | null;
}
export interface CallOptions { maxTokens: number; temperature?: number; timeoutMs?: number; stream?: boolean; fetchImpl?: typeof fetch }

export async function callProvider(provider: ProviderId, model: string, messages: ChatMessage[], apiKey: string, opts: CallOptions): Promise<ProviderReply> {
  const info = PROVIDERS[provider];
  const f = opts.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const chat = messages.filter((m) => m.role !== "system");
  const stream = !!opts.stream;
  const t0 = Date.now();
  let res: Response;
  try {
    if (info.protocol === "anthropic") {
      res = await f(`${info.baseUrl}/messages`, {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens, temperature: opts.temperature, stream, ...(system ? { system } : {}), messages: chat }),
        signal,
      });
    } else {
      res = await f(`${info.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens, temperature: opts.temperature, stream, ...(stream ? { stream_options: { include_usage: true } } : {}), messages }),
        signal,
      });
    }
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === "TimeoutError" || name === "AbortError") throw new ProviderError("timeout", `Provider did not respond within ${(opts.timeoutMs ?? 30_000) / 1000}s.`);
    throw new ProviderError("network", scrubSecrets(`Network error: ${(e as Error)?.message ?? "unknown"}`).slice(0, 300));
  }
  if (!res.ok) throw normalizeHttpError(res.status, await res.text().catch(() => ""), apiKey, res.headers.get("retry-after"));
  return stream ? readStream(res, info.protocol, t0) : readJson(res, info.protocol);
}

async function readJson(res: Response, protocol: "openai" | "anthropic"): Promise<ProviderReply> {
  const raw = await res.text();
  let j: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { j = JSON.parse(raw); } catch { throw new ProviderError("malformed", "Provider returned a non-JSON body."); }
  if (protocol === "anthropic") {
    if (!Array.isArray(j?.content)) throw new ProviderError("malformed", "Anthropic response missing content array.");
    return {
      text: j.content.map((c: { text?: string }) => c.text ?? "").join(""),
      inputTokens: j.usage?.input_tokens ?? null,
      outputTokens: j.usage?.output_tokens ?? null,
      cachedInputTokens: j.usage?.cache_read_input_tokens ?? null,
      ttftMs: null,
    };
  }
  const text = j?.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new ProviderError("malformed", "OpenAI-compatible response missing choices[0].message.content.");
  return { text, inputTokens: j.usage?.prompt_tokens ?? null, outputTokens: j.usage?.completion_tokens ?? null, cachedInputTokens: j.usage?.prompt_tokens_details?.cached_tokens ?? null, ttftMs: null };
}

/** Server-sent-event reader that measures time-to-first-token. */
async function readStream(res: Response, protocol: "openai" | "anthropic", t0: number): Promise<ProviderReply> {
  if (!res.body) throw new ProviderError("malformed", "Streaming response had no body.");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", text = "", ttft: number | null = null, inT: number | null = null, outT: number | null = null, cached: number | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let ev: any; // eslint-disable-line @typescript-eslint/no-explicit-any
      try { ev = JSON.parse(data); } catch { continue; }
      let delta = "";
      if (protocol === "anthropic") {
        if (ev.type === "content_block_delta") delta = ev.delta?.text ?? "";
        if (ev.type === "message_start") { inT = ev.message?.usage?.input_tokens ?? inT; cached = ev.message?.usage?.cache_read_input_tokens ?? cached; }
        if (ev.type === "message_delta") outT = ev.usage?.output_tokens ?? outT;
      } else {
        delta = ev.choices?.[0]?.delta?.content ?? "";
        if (ev.usage) { inT = ev.usage.prompt_tokens ?? inT; outT = ev.usage.completion_tokens ?? outT; cached = ev.usage.prompt_tokens_details?.cached_tokens ?? cached; }
      }
      if (delta) { if (ttft == null) ttft = Date.now() - t0; text += delta; }
    }
  }
  if (!text) throw new ProviderError("malformed", "Stream ended without any content.");
  return { text, inputTokens: inT, outputTokens: outT, cachedInputTokens: cached, ttftMs: ttft };
}

/** Cheap authenticated call (model list) used by "Test connection". */
export async function testConnection(provider: ProviderId, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const info = PROVIDERS[provider];
  const t0 = Date.now();
  try {
    const res = await fetchImpl(`${info.baseUrl}/models`, {
      headers: info.protocol === "anthropic" ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01" } : { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true, message: "Credential accepted by provider.", latencyMs: Date.now() - t0 };
    const err = normalizeHttpError(res.status, await res.text().catch(() => ""), apiKey);
    return { ok: false, message: err.message, latencyMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, message: scrubSecrets(`Could not reach provider: ${(e as Error).message}`), latencyMs: Date.now() - t0 };
  }
}
