/**
 * NexusAI TypeScript SDK — zero dependencies, uses global fetch (Node 18+, browsers, edge).
 *
 *   const nexus = new NexusAI({ apiKey: process.env.NEXUSAI_API_KEY!, baseURL: process.env.NEXUSAI_BASE_URL! });
 *
 *   // 1) Observe a call you make yourself (tracks latency, tokens, errors, cost, spans)
 *   const answer = await nexus.observe({ project: "my-ai-app", provider: "openai", model: "gpt-4o-mini", input: prompt }, async (ctx) => {
 *     const r = await openai.chat.completions.create({ model: "gpt-4o-mini", messages: [{ role: "user", content: prompt }] });
 *     return { result: r.choices[0].message.content, output: r.choices[0].message.content, usage: { inputTokens: r.usage?.prompt_tokens, outputTokens: r.usage?.completion_tokens } };
 *   });
 *
 *   // 2) Let NexusAI route + execute (uses the provider keys stored in your workspace)
 *   const out = await nexus.run({ prompt: "Explain machine learning", strategy: "balanced" });
 *
 * Telemetry delivery is best-effort: a NexusAI outage never breaks your application (see `onError`).
 * Prompt/response text is NOT sent unless `captureContent: true`; use `redact` to scrub before sending.
 */
export interface NexusOptions {
  apiKey: string;
  baseURL: string;
  /** Default application label attached to every event. */
  project?: string;
  timeoutMs?: number;
  /** Send prompt/response text to NexusAI (default false: metadata only). */
  captureContent?: boolean;
  /** Transform text before it leaves your process (e.g. remove PII). */
  redact?: (text: string) => string;
  /** Called when telemetry delivery fails. Defaults to console.warn. */
  onError?: (err: Error) => void;
  fetch?: typeof fetch;
}

export class NexusAIError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = "NexusAIError";
  }
}

export interface Usage { inputTokens?: number | null; outputTokens?: number | null; cachedInputTokens?: number | null }
export interface ObserveArgs { project?: string; provider: string; model: string; input?: string; metadata?: Record<string, unknown>; traceId?: string; idempotencyKey?: string; promptVersionId?: string }
export interface SpanHandle { span<T>(name: string, fn: () => Promise<T>, attributes?: Record<string, unknown>): Promise<T> }
export interface ObserveResult<T> { result: T; output?: string; usage?: Usage; costUsd?: number }

export interface RunArgs { prompt: string; system?: string; strategy?: "balanced" | "quality" | "speed" | "cost"; policyId?: string; provider?: string; model?: string; strictPin?: boolean; app?: string; metadata?: Record<string, unknown>; maxTokens?: number; temperature?: number; idempotencyKey?: string; promptVersionId?: string; traceparent?: string }
export interface RunResponse { id: string; traceId: string; status: "success" | "failed"; provider: string; model: string; response: string | null; error: string | null; usage: Usage; latencyMs: number | null; costUsd: number | null; costKind: string; fallbackUsed: boolean; routing: { reason: string; strategy: string } }

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

export class NexusAI {
  private o: Required<Pick<NexusOptions, "timeoutMs" | "captureContent">> & NexusOptions;
  constructor(options: NexusOptions) {
    if (!options.apiKey) throw new Error("NexusAI: apiKey is required");
    if (!options.baseURL) throw new Error("NexusAI: baseURL is required");
    this.o = { timeoutMs: 10_000, captureContent: false, ...options, baseURL: options.baseURL.replace(/\/+$/, "") };
  }

  private async http<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, timeout = this.o.timeoutMs): Promise<T> {
    const f = this.o.fetch ?? fetch;
    const res = await f(`${this.o.baseURL}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${this.o.apiKey}`, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
    const json = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
    if (!res.ok) throw new NexusAIError(res.status, json?.error ?? `HTTP ${res.status}`, json?.code);
    return json as T;
  }

  private text(s: string | undefined) {
    if (!this.o.captureContent || s == null) return undefined;
    return this.o.redact ? this.o.redact(s) : s;
  }
  private warn(e: unknown) { (this.o.onError ?? ((x: Error) => console.warn(`[nexusai] ${x.message}`)))(e as Error); }

  /** Low-level: record an execution that already happened. Resolves to the stored ids; throws on failure. */
  record(e: { project?: string; provider: string; model: string; status: "success" | "failed"; input?: string; output?: string; usage?: Usage; latencyMs?: number; ttftMs?: number; costUsd?: number; errorCode?: string; errorMessage?: string; traceId?: string; spans?: { name: string; durationMs: number; status?: "ok" | "error"; attributes?: Record<string, unknown> }[]; metadata?: Record<string, unknown>; idempotencyKey?: string; promptVersionId?: string }) {
    return this.http<{ id: string; traceId: string; costUsd: number | null; costKind: string }>("POST", "ingest", {
      app: e.project ?? this.o.project, provider: e.provider, model: e.model, status: e.status, input: this.text(e.input), output: this.text(e.output),
      inputTokens: e.usage?.inputTokens ?? undefined, outputTokens: e.usage?.outputTokens ?? undefined, cachedInputTokens: e.usage?.cachedInputTokens ?? undefined,
      latencyMs: e.latencyMs, ttftMs: e.ttftMs, costUsd: e.costUsd, errorCode: e.errorCode, errorMessage: e.errorMessage?.slice(0, 1000), traceId: e.traceId, spans: e.spans, metadata: e.metadata, idempotencyKey: e.idempotencyKey, promptVersionId: e.promptVersionId,
    });
  }

  /** Runs `fn`, measures it and records the execution (success or failure). Re-throws the original error. */
  async observe<T>(args: ObserveArgs, fn: (ctx: SpanHandle & { traceId: string }) => Promise<ObserveResult<T>>): Promise<T> {
    const traceId = args.traceId ?? hex(16);
    const spans: { name: string; durationMs: number; status: "ok" | "error"; attributes?: Record<string, unknown> }[] = [];
    const ctx = { traceId, span: async <S>(name: string, f: () => Promise<S>, attributes?: Record<string, unknown>) => { const t = Date.now(); try { const r = await f(); spans.push({ name, durationMs: Date.now() - t, status: "ok", attributes }); return r; } catch (e) { spans.push({ name, durationMs: Date.now() - t, status: "error", attributes }); throw e; } } };
    const t0 = Date.now();
    const base = { project: args.project, provider: args.provider, model: args.model, input: args.input, traceId, metadata: args.metadata, idempotencyKey: args.idempotencyKey, promptVersionId: args.promptVersionId, spans };
    try {
      const r = await fn(ctx);
      this.record({ ...base, status: "success", output: r.output, usage: r.usage, costUsd: r.costUsd, latencyMs: Date.now() - t0 }).catch((e) => this.warn(e));
      return r.result;
    } catch (err) {
      const e = err as Error & { status?: number; code?: string };
      this.record({ ...base, status: "failed", latencyMs: Date.now() - t0, errorCode: String(e.code ?? e.status ?? e.name ?? "error").slice(0, 60), errorMessage: e.message }).catch((x) => this.warn(x));
      throw err;
    }
  }

  /** Wraps a streaming call: yields chunks unchanged, measures time-to-first-token and records when the stream ends. */
  async *observeStream(args: ObserveArgs, fn: () => AsyncIterable<string>, usage?: () => Usage | undefined): AsyncGenerator<string> {
    const traceId = args.traceId ?? hex(16), t0 = Date.now();
    let ttft: number | undefined, out = "", failed: Error | null = null;
    try { for await (const chunk of fn()) { if (ttft === undefined) ttft = Date.now() - t0; out += chunk; yield chunk; } }
    catch (e) { failed = e as Error; throw e; }
    finally {
      this.record({ project: args.project, provider: args.provider, model: args.model, input: args.input, output: out, status: failed ? "failed" : "success", usage: usage?.(), latencyMs: Date.now() - t0, ttftMs: ttft, traceId, metadata: args.metadata, errorMessage: failed?.message, errorCode: failed ? "stream_error" : undefined, idempotencyKey: args.idempotencyKey }).catch((e) => this.warn(e));
    }
  }

  /** Ask NexusAI to route and execute using the provider keys in your workspace. */
  run(a: RunArgs): Promise<RunResponse> {
    const { idempotencyKey, traceparent, ...rest } = a;
    return this.http<RunResponse>("POST", "executions", { app: this.o.project, ...rest, idempotencyKey }, traceparent ? { traceparent } : {}, 120_000);
  }

  /** Attach a custom evaluation score (0–1) to an execution. */
  score(executionId: string, s: { metric: string; score: number; reasoning?: string }) {
    return this.http<{ id: string }>("POST", `executions/${executionId}/scores`, s);
  }

  getExecution(id: string) { return this.http<Record<string, unknown>>("GET", `executions/${id}`); }
  listExecutions(q: Record<string, string | number> = {}) { return this.http<{ items: unknown[]; total: number }>("GET", `executions?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`); }
}

export default NexusAI;
