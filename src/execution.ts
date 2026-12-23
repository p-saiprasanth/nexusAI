/**
 * Unified execution pipeline (gateway + ingest + evaluation + judge calls all use this).
 *  validate → idempotency → classify → rank (policy + measured history) → provider attempts
 *  (retry w/ backoff → fallback → circuit breaker) → cost → persist trace/spans/logs/decision atomically.
 * Evaluation never blocks the response; asynchronous evaluators call back into this pipeline.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { findModel, PROVIDERS, type ProviderId } from "./catalog";
import { decryptSecret } from "./crypto";
import { db } from "./db";
import { nxActivity, nxExecutionAttempts, nxExecutions, nxLogs, nxProviderHealth, nxProviders, nxRoutingDecisions, nxSpans, nxWorkspaces } from "./db/schema";
import { computeCost, costToDb } from "./engine/cost";
import { redactText, isRedactMode, scrubSecrets, type RedactMode } from "./engine/redact";
import { backoffMs, circuitNext, type CircuitState } from "./engine/scoring";
import { callProvider, ProviderError, type ChatMessage, type ProviderReply } from "./providers";
import { getPrice, planRoute, recordProviderOutcome, resolvePolicy } from "./services/routing";
import { Recorder, newSpanId, newTraceId, parseTraceparent, isTraceId } from "./services/telemetry";

export class ExecError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export interface RunInput {
  prompt: string;
  system?: string;
  strategy?: string;
  policyId?: string | null;
  provider?: string;
  model?: string;
  strictPin?: boolean; // pinned model only: no fallback to other models
  appName?: string;
  promptVersionId?: string | null;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  stream?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  origin?: "gateway" | "console" | "evaluation" | "judge";
  actor?: string;
  traceparent?: string | null;
}

export const MAX_PROMPT_CHARS = 16_000;
const MAX_TOTAL_ATTEMPTS = 6;
const DEADLINE_MS = 90_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function workspaceRedactMode(project: string): Promise<RedactMode> {
  const [w] = await db.select({ m: nxWorkspaces.redactMode }).from(nxWorkspaces).where(eq(nxWorkspaces.id, project));
  return isRedactMode(w?.m) ? w.m : "pii";
}

export interface RunResult {
  id: string; traceId: string; status: "success" | "failed"; provider: string; model: string; response: string | null; error: string | null; errorCode: string | null;
  attempts: number; retryCount: number; fallbackUsed: boolean; taskType: string; latencyMs: number | null; ttftMs: number | null;
  usage: { inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null };
  costUsd: number | null; costKind: string; routing: { strategy: string; policy: string; reason: string; candidates: unknown[] }; replayed?: boolean;
}

async function replay(project: string, key: string): Promise<RunResult | null> {
  const [x] = await db.select().from(nxExecutions).where(and(eq(nxExecutions.project, project), eq(nxExecutions.idempotencyKey, key)));
  if (!x) return null;
  const [d] = await db.select().from(nxRoutingDecisions).where(eq(nxRoutingDecisions.executionId, x.id));
  const attempts = await db.select({ id: nxExecutionAttempts.id }).from(nxExecutionAttempts).where(eq(nxExecutionAttempts.executionId, x.id));
  return {
    id: x.id, traceId: x.traceId ?? "", status: x.status as "success" | "failed", provider: x.provider, model: x.model, response: x.responsePreview, error: x.errorMessage, errorCode: x.errorCode,
    attempts: attempts.length, retryCount: x.retryCount, fallbackUsed: x.fallbackUsed, taskType: x.taskType ?? "qa", latencyMs: x.latencyMs, ttftMs: x.ttftMs,
    usage: { inputTokens: x.inputTokens, outputTokens: x.outputTokens, cachedInputTokens: x.cachedInputTokens },
    costUsd: x.costUsd == null ? null : Number(x.costUsd), costKind: x.costKind,
    routing: { strategy: x.strategy, policy: d?.policyId ?? "built-in", reason: d?.reason ?? "", candidates: d?.candidates ?? [] }, replayed: true,
  };
}

type Attempt = typeof nxExecutionAttempts.$inferInsert;

export async function runExecution(project: string, input: RunInput): Promise<RunResult> {
  const prompt = input.prompt.trim();
  if (!prompt) throw new ExecError(400, "invalid_prompt", "Prompt is required.");
  if (prompt.length > MAX_PROMPT_CHARS) throw new ExecError(400, "invalid_prompt", `Prompt must be ${MAX_PROMPT_CHARS} characters or fewer.`);
  if (input.idempotencyKey) {
    const hit = await replay(project, input.idempotencyKey);
    if (hit) return hit;
  }

  const rows = await db.select().from(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.status, "connected")));
  if (!rows.length) throw new ExecError(409, "no_provider", "Connect at least one provider with a real API key before running an execution.");
  const encrypted = new Map(rows.map((r) => [r.provider as ProviderId, r.encryptedKey]));

  let pinned: { provider: string; model: string } | null = null;
  if (input.provider && input.model) {
    if (!findModel(input.provider, input.model) || !encrypted.has(input.provider as ProviderId)) throw new ExecError(400, "invalid_model", "Pinned model is unknown or its provider is not connected.");
    pinned = { provider: input.provider, model: input.model };
  } else if (input.provider || input.model) throw new ExecError(400, "invalid_model", "Provide both provider and model to pin a model.");

  const [policy, redact, healthRows] = await Promise.all([
    resolvePolicy(project, { policyId: input.policyId, strategy: input.strategy }),
    workspaceRedactMode(project),
    db.select().from(nxProviderHealth).where(eq(nxProviderHealth.project, project)),
  ]);
  const plan = await planRoute(project, { prompt: input.system ? `${input.system}\n${prompt}` : prompt, policy, providers: [...encrypted.keys()], source: "live" });
  let order = plan.eligible;
  if (pinned) {
    const hit = plan.ranked.find((c) => c.provider === pinned!.provider && c.model === pinned!.model);
    const pc = hit ? { ...hit, excluded: undefined } : { provider: pinned.provider, model: pinned.model, score: 0, breakdown: {} };
    order = input.strictPin ? [pc] : [pc, ...order.filter((c) => c !== hit)];
  }
  if (!order.length) throw new ExecError(422, "no_eligible_model", `No model satisfies the routing policy: ${plan.ranked.map((c) => `${c.model}: ${c.excluded}`).join("; ") || "no candidates"}`);
  const chosen = order.slice(0, 1 + (input.strictPin ? 0 : policy.maxFallbacks));

  const executionId = randomUUID();
  const trace = parseTraceparent(input.traceparent);
  const traceId = trace?.traceId ?? newTraceId();
  const rec = new Recorder(project, traceId, executionId, "live");
  const rootId = newSpanId();
  const startedAt = new Date();
  const messages: ChatMessage[] = [...(input.system ? [{ role: "system" as const, content: input.system }] : []), { role: "user", content: prompt }];
  const circuit = new Map<string, CircuitState>(healthRows.map((h) => [h.provider, { state: h.state as CircuitState["state"], consecutiveFailures: h.consecutiveFailures, openedAt: h.openedAt }]));
  const touched = new Map<string, { ok: boolean; error: string | null }>();
  const attempts: Attempt[] = [];
  let winner: { idx: number; provider: ProviderId; model: string; reply: ProviderReply; latency: number } | null = null;
  let lastError: { code: string; message: string } = { code: "unknown", message: "Unknown error" };
  let attemptNo = 0;
  const deadline = Date.now() + DEADLINE_MS;

  rec.log("info", "request", `Request received (${prompt.length} chars) from ${input.origin ?? "gateway"}.`, { attributes: { origin: input.origin ?? "gateway", appName: input.appName, promptChars: prompt.length } });
  rec.span("classify", startedAt, 1, { parent: rootId, attributes: { taskType: plan.classification.taskType, complexity: plan.classification.complexity, confidence: plan.classification.confidence, signals: plan.classification.signals } });
  rec.span("route", startedAt, 2, { parent: rootId, attributes: { policy: policy.name, strategy: policy.strategy, adaptive: policy.adaptive, selected: `${chosen[0].provider}/${chosen[0].model}`, candidates: plan.ranked.length } });
  rec.log("info", "routing", plan.reason, { provider: chosen[0].provider, model: chosen[0].model, attributes: { policy: policy.name, taskType: plan.classification.taskType } });

  const tryCall = async (idx: number, kind: "initial" | "retry" | "fallback" | "quality_retry", r: number): Promise<boolean> => {
    const c = chosen[idx];
    attemptNo++;
    const t0 = Date.now();
    const st = new Date();
    try {
      const maxTokens = Math.min(input.maxTokens ?? 1024, findModel(c.provider, c.model)?.maxOutputTokens ?? 1024);
      const reply = await callProvider(c.provider as ProviderId, c.model, messages, decryptSecret(encrypted.get(c.provider as ProviderId)!), { maxTokens, temperature: input.temperature, timeoutMs: input.timeoutMs ?? 30_000, stream: input.stream });
      const latency = Date.now() - t0;
      attempts.push({ project, executionId, attemptNo, provider: c.provider, model: c.model, status: "success", kind, latencyMs: latency, source: "live", createdAt: st });
      rec.span("provider.call", st, latency, { parent: rootId, kind: "client", attributes: { provider: c.provider, model: c.model, attempt: attemptNo, kind, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, ttftMs: reply.ttftMs } });
      rec.log("info", "response", `${c.model} responded in ${latency}ms.`, { provider: c.provider, model: c.model, attributes: { attempt: attemptNo, latencyMs: latency, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens } });
      circuit.set(c.provider, circuitNext(circuit.get(c.provider) ?? null, true));
      touched.set(c.provider, { ok: true, error: null });
      winner = { idx, provider: c.provider as ProviderId, model: c.model, reply, latency };
      return true;
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError("unknown", scrubSecrets(e instanceof Error ? e.message : "Provider call failed"));
      const latency = Date.now() - t0;
      lastError = { code: pe.code, message: pe.message };
      attempts.push({ project, executionId, attemptNo, provider: c.provider, model: c.model, status: "failed", errorCode: pe.code, errorMessage: pe.message, kind, latencyMs: latency, source: "live", createdAt: st });
      rec.span("provider.call", st, latency, { parent: rootId, kind: "client", status: "error", attributes: { provider: c.provider, model: c.model, attempt: attemptNo, kind, "error.code": pe.code } });
      rec.log(pe.retryable ? "warn" : "error", "provider_error", `${c.model} failed (${pe.code}): ${pe.message}`, { provider: c.provider, model: c.model, attributes: { attempt: attemptNo, code: pe.code, retryable: pe.retryable } });
      if (pe.countsAgainstHealth) {
        circuit.set(c.provider, circuitNext(circuit.get(c.provider) ?? null, false));
        touched.set(c.provider, { ok: false, error: pe.message });
      }
      if (pe.retryable && r < policy.maxRetries && attemptNo < MAX_TOTAL_ATTEMPTS) {
        const wait = pe.retryAfterMs ? Math.min(pe.retryAfterMs, 5000) : backoffMs(r);
        rec.log("info", "retry", `Retrying ${c.model} in ${wait}ms (backoff).`, { provider: c.provider, model: c.model, attributes: { waitMs: wait } });
        await sleep(wait);
        return tryCall(idx, "retry", r + 1);
      }
      return false;
    }
  };

  for (let i = 0; i < chosen.length && !winner; i++) {
    if (attemptNo >= MAX_TOTAL_ATTEMPTS || Date.now() > deadline) break;
    if (i > 0) rec.log("warn", "fallback", `Falling back to ${chosen[i].model} after ${chosen[i - 1].model} failed.`, { provider: chosen[i].provider, model: chosen[i].model });
    await tryCall(i, i === 0 ? "initial" : "fallback", 0);
  }

  // Optional, evaluation-backed quality retry (distinct from transport failure handling above).
  let qualityNote: string | null = null;
  if (winner && policy.qualityRetry.enabled && input.origin !== "judge" && input.origin !== "evaluation") {
    try {
      const { judgeQuality } = await import("./services/evals");
      for (let q = 0; q < Math.min(policy.qualityRetry.maxRetries, 2) && winner && attemptNo < MAX_TOTAL_ATTEMPTS; q++) {
        const w: { idx: number; reply: ProviderReply } = winner;
        const verdict = await judgeQuality(project, prompt, w.reply.text);
        if (!verdict) { qualityNote = "Quality check skipped: no evaluator model configured."; break; }
        rec.log("info", "evaluation", `Quality check score ${verdict.toFixed(2)} (min ${policy.qualityRetry.minScore}).`, { attributes: { score: verdict, minScore: policy.qualityRetry.minScore } });
        if (verdict >= policy.qualityRetry.minScore || w.idx + 1 >= chosen.length) break;
        const prev = winner;
        winner = null;
        if (!(await tryCall(w.idx + 1, "quality_retry", policy.maxRetries))) { winner = prev; break; }
      }
    } catch (e) {
      qualityNote = `Quality check failed: ${(e as Error).message}`;
      rec.log("error", "evaluation", qualityNote);
    }
  }

  const total = Date.now() - startedAt.getTime();
  const win = winner as { idx: number; provider: ProviderId; model: string; reply: ProviderReply; latency: number } | null;
  const final = win ?? { idx: 0, provider: chosen[0].provider as ProviderId, model: chosen[0].model, reply: null, latency: null };
  const price = win ? await getPrice(project, final.provider, final.model, "live") : null;
  const cost = win ? computeCost({ inputTokens: win.reply.inputTokens, outputTokens: win.reply.outputTokens, cachedInputTokens: win.reply.cachedInputTokens }, price) : { costUsd: null, kind: "unknown" as const };
  const baseline = plan.candidateInputs.filter((c) => c.price && plan.eligible.some((e) => e.provider === c.provider && e.model === c.model)).sort((a, b) => b.qualityPrior - a.qualityPrior)[0];
  const baselineCost = win && baseline?.price && win.reply.inputTokens != null && win.reply.outputTokens != null && cost.costUsd != null
    ? (win.reply.inputTokens * baseline.price.inputPerMtok + win.reply.outputTokens * baseline.price.outputPerMtok) / 1e6 : null;
  const retryCount = attempts.filter((a) => a.kind === "retry").length;
  const fallbackUsed = attempts.some((a) => a.kind === "fallback");
  const status = win ? "success" : "failed";
  const estBreakdown = chosen[0].breakdown?.estCostUsd;

  rec.span("gateway.request", startedAt, total, { id: rootId, parent: trace?.parentSpanId ?? null, kind: "server", status: win ? "ok" : "error", attributes: { "nexus.execution_id": executionId, app: input.appName, status, attempts: attempts.length, taskType: plan.classification.taskType } });
  if (!win) rec.log("error", "response", `Execution failed after ${attempts.length} attempt(s): ${lastError.message}`, { attributes: { code: lastError.code } });

  const execRow = {
    id: executionId, project, appName: input.appName ?? null, traceId, provider: final.provider, model: final.model, status, strategy: policy.strategy, taskType: plan.classification.taskType,
    origin: input.origin ?? "gateway", promptVersionId: input.promptVersionId ?? null, promptPreview: redactText(prompt, redact, 240) ?? "", responsePreview: win ? redactText(win.reply.text, redact, 600) : null,
    inputTokens: win?.reply.inputTokens ?? null, outputTokens: win?.reply.outputTokens ?? null, cachedInputTokens: win?.reply.cachedInputTokens ?? null,
    latencyMs: win ? total : null, ttftMs: win?.reply.ttftMs ?? null, retryCount, fallbackUsed, costUsd: costToDb(cost.costUsd), costKind: cost.kind,
    errorCode: win ? null : lastError.code, errorMessage: win ? null : lastError.message, idempotencyKey: input.idempotencyKey ?? null, actor: input.actor ?? null,
    metadata: { ...(input.metadata ?? {}), ...(qualityNote ? { qualityNote } : {}) }, source: "live" as const, createdAt: startedAt,
  };

  try {
    await db.transaction(async (tx) => {
      await tx.insert(nxExecutions).values(execRow);
      await tx.insert(nxRoutingDecisions).values({
        project, executionId, strategy: policy.strategy, policyId: policy.id, taskType: plan.classification.taskType, adaptive: policy.adaptive, selectedProvider: final.provider, selectedModel: final.model,
        reason: pinned ? `Model pinned by the caller: ${pinned.model}${input.strictPin ? " (strict)" : "; ranked candidates kept as fallbacks"}. ${plan.reason}` : plan.reason,
        candidates: plan.ranked.slice(0, 8), estimatedCostUsd: typeof estBreakdown === "number" ? estBreakdown.toFixed(8) : null, baselineCostUsd: costToDb(baselineCost), source: "live", createdAt: startedAt,
      });
      if (attempts.length) await tx.insert(nxExecutionAttempts).values(attempts);
      await tx.insert(nxSpans).values(rec.spans);
      await tx.insert(nxLogs).values(rec.logs);
      if (!input.origin || input.origin === "gateway" || input.origin === "console") {
        await tx.insert(nxActivity).values({ project, type: win ? "execution.completed" : "execution.failed", actor: input.actor ?? "api", message: win ? `Execution completed on ${final.model} (${attempts.length} attempt${attempts.length > 1 ? "s" : ""}).` : `Execution failed after ${attempts.length} attempt(s).`, metadata: { executionId, traceId }, source: "live" });
      }
    });
  } catch (e) {
    if (input.idempotencyKey && (e as { cause?: { code?: string } }).cause?.code === "23505") {
      const hit = await replay(project, input.idempotencyKey);
      if (hit) return hit;
    }
    throw e;
  }

  // Provider health is a separate best-effort write: a failure here must not corrupt the execution record.
  await Promise.all([...touched].map(([p, o]) => recordProviderOutcome(project, p, o.ok, o.error, circuit.get(p)!).catch((e) => console.error("[health]", e.message))));

  return {
    id: executionId, traceId, status, provider: final.provider, model: final.model, response: win?.reply.text ?? null, error: win ? null : lastError.message, errorCode: win ? null : lastError.code,
    attempts: attempts.length, retryCount, fallbackUsed, taskType: plan.classification.taskType, latencyMs: win ? total : null, ttftMs: win?.reply.ttftMs ?? null,
    usage: { inputTokens: win?.reply.inputTokens ?? null, outputTokens: win?.reply.outputTokens ?? null, cachedInputTokens: win?.reply.cachedInputTokens ?? null },
    costUsd: cost.costUsd, costKind: cost.kind, routing: { strategy: policy.strategy, policy: policy.name, reason: plan.reason, candidates: plan.ranked.slice(0, 6) },
  };
}

/* ───────── ingest: record an execution that happened inside the caller's own application ───────── */
export interface IngestInput {
  app?: string; provider: string; model: string; input?: string; output?: string; status: "success" | "failed";
  inputTokens?: number | null; outputTokens?: number | null; cachedInputTokens?: number | null; latencyMs?: number | null; ttftMs?: number | null;
  costUsd?: number | null; errorCode?: string; errorMessage?: string; traceId?: string; spans?: { name: string; durationMs: number; status?: "ok" | "error"; attributes?: Record<string, unknown> }[];
  metadata?: Record<string, unknown>; idempotencyKey?: string; promptVersionId?: string | null; retryCount?: number; actor?: string;
}

export async function recordExternal(project: string, i: IngestInput) {
  if (i.idempotencyKey) {
    const hit = await replay(project, i.idempotencyKey);
    if (hit) return { id: hit.id, traceId: hit.traceId, costUsd: hit.costUsd, costKind: hit.costKind, replayed: true };
  }
  const redact = await workspaceRedactMode(project);
  const executionId = randomUUID();
  const traceId = isTraceId(i.traceId) ? i.traceId.toLowerCase() : newTraceId();
  const now = Date.now();
  const startedAt = new Date(now - (i.latencyMs ?? 0));
  const price = await getPrice(project, i.provider, i.model, "live", startedAt);
  const computed = computeCost({ inputTokens: i.inputTokens, outputTokens: i.outputTokens, cachedInputTokens: i.cachedInputTokens }, price);
  const cost = i.costUsd != null ? { costUsd: i.costUsd, kind: "provider_reported" as const } : computed;
  const rec = new Recorder(project, traceId, executionId, "live");
  const rootId = rec.span("app.llm_call", startedAt, i.latencyMs ?? 0, { kind: "client", status: i.status === "success" ? "ok" : "error", attributes: { provider: i.provider, model: i.model, app: i.app, inputTokens: i.inputTokens, outputTokens: i.outputTokens } });
  for (const s of (i.spans ?? []).slice(0, 50)) rec.span(s.name.slice(0, 120), startedAt, s.durationMs, { parent: rootId, status: s.status, attributes: s.attributes });
  rec.log(i.status === "success" ? "info" : "error", i.status === "success" ? "response" : "provider_error", i.status === "success" ? `External call to ${i.model} recorded.` : `External call to ${i.model} failed: ${i.errorMessage ?? i.errorCode ?? "unknown"}`, { provider: i.provider, model: i.model, attributes: { code: i.errorCode } });
  await db.transaction(async (tx) => {
    await tx.insert(nxExecutions).values({
      id: executionId, project, appName: i.app ?? null, traceId, provider: i.provider, model: i.model, status: i.status, strategy: "external", origin: "ingest", promptVersionId: i.promptVersionId ?? null,
      promptPreview: redactText(i.input ?? "", redact, 240) ?? "", responsePreview: redactText(i.output, redact, 600), inputTokens: i.inputTokens ?? null, outputTokens: i.outputTokens ?? null,
      cachedInputTokens: i.cachedInputTokens ?? null, latencyMs: i.latencyMs ?? null, ttftMs: i.ttftMs ?? null, retryCount: i.retryCount ?? 0, costUsd: costToDb(cost.costUsd), costKind: cost.kind,
      errorCode: i.errorCode ?? null, errorMessage: i.errorMessage ? scrubSecrets(i.errorMessage).slice(0, 500) : null, idempotencyKey: i.idempotencyKey ?? null, actor: i.actor ?? null, metadata: i.metadata ?? null, source: "live", createdAt: startedAt,
    });
    await tx.insert(nxSpans).values(rec.spans);
    await tx.insert(nxLogs).values(rec.logs);
  });
  return { id: executionId, traceId, costUsd: cost.costUsd, costKind: cost.kind, replayed: false };
}

export const providerLabel = (p: string) => PROVIDERS[p as ProviderId]?.label ?? p;
