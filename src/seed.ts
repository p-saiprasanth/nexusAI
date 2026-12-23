/**
 * Demo seed for NexusAI. Everything is flagged source = 'demo' and is shown separately from live data.
 *  - Deterministic ids (sha256(project:key)) + ON CONFLICT DO NOTHING → idempotent; re-running inserts 0 rows.
 *  - Never touches nx_providers / nx_keys, never writes secrets, never updates or deletes live rows.
 *  - Built with the SAME engines as production: classifier, weighted ranking, cost formula, eval metrics,
 *    and finalizeRun() for summaries, so dashboards, routing analytics and eval reports agree with the rows.
 *  - Prices are explicitly "illustrative" (not official) and model outputs are synthetic.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { CATALOG, capabilitiesOf } from "./catalog";
import { db } from "./db";
import {
  nxActivity, nxAlertRules, nxAlerts, nxEvalCases, nxEvalDatasetVersions, nxEvalDatasets, nxEvalJudges, nxEvalResults, nxEvalRuns, nxExecutionAttempts, nxExecutions, nxLogs, nxModelPricing, nxModels,
  nxProfiles, nxPromptVersions, nxPrompts, nxRoutingDecisions, nxRoutingPolicies, nxSpans,
} from "./db/schema";
import { classifyQuery } from "./engine/classify";
import { computeCost, costToDb } from "./engine/cost";
import { DEFAULT_RUBRIC } from "./engine/judge";
import { PASS_THRESHOLD, mean, scoreDeterministic } from "./engine/metrics";
import { STRATEGY_WEIGHTS, explainDecision, rankCandidates, type CandidateInput } from "./engine/scoring";
import { finalizeRun } from "./services/evals";

export const FOUNDER_PROFILE = {
  name: "K Sai Sanjit Reddy",
  role: "Founder & Developer",
  headline: "Building NexusAI — Unified AI Infrastructure Platform.",
  bio: "Computer Science and Engineering student passionate about Artificial Intelligence, Machine Learning, and scalable software engineering. Building NexusAI to unify LLM observability, agent evaluations, and intelligent model routing into one developer infrastructure platform.",
  vision: "Making AI applications easier to monitor, evaluate, optimize, and scale through intelligent infrastructure.",
};

const DAY = 86_400_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export function demoId(project: string, key: string) {
  const h = sha(`${project}:${key}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const traceIdFor = (p: string, k: string) => sha(`${p}:trace:${k}`).slice(0, 32);
const spanIdFor = (p: string, k: string) => sha(`${p}:span:${k}`).slice(0, 16);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Illustrative demo prices (USD per 1M tokens). NOT official rates; stored with verification = 'illustrative'. */
const PRICE: Record<string, [number, number]> = {
  "gpt-4o-mini": [0.15, 0.6], "claude-sonnet-4-5": [3, 15], "gemini-2.5-flash": [0.3, 2.5], "mistral-small-latest": [0.2, 0.6], "deepseek-chat": [0.27, 1.1], "llama-3.3-70b-versatile": [0.59, 0.79],
};
const BASE_LATENCY: Record<string, number> = { "gpt-4o-mini": 780, "claude-sonnet-4-5": 1450, "gemini-2.5-flash": 520, "mistral-small-latest": 640, "deepseek-chat": 1100, "llama-3.3-70b-versatile": 310 };
const QUALITY: Record<string, number> = { "gpt-4o-mini": 0.74, "claude-sonnet-4-5": 0.95, "gemini-2.5-flash": 0.85, "mistral-small-latest": 0.7, "deepseek-chat": 0.8, "llama-3.3-70b-versatile": 0.78 };
const EFFECTIVE = new Date(Date.UTC(2025, 0, 1));
const priceOf = (m: string) => ({ inputPerMtok: PRICE[m][0], outputPerMtok: PRICE[m][1], verification: "illustrative" as const });

const TEMPLATES = [
  { prompt: "Summarise this support ticket thread into three bullet points.", app: "support-bot", pv: "support" },
  { prompt: "Classify the sentiment of this customer review.", app: "support-bot", pv: null },
  { prompt: "Extract the invoice number, date and total from the text below. Return JSON.", app: "doc-pipeline", pv: "invoice" },
  { prompt: "Write a polite follow-up email about a delayed shipment.", app: "support-bot", pv: null },
  { prompt: "Explain this stack trace and suggest a fix for the TypeScript bug.", app: "code-review", pv: null },
  { prompt: "Analyze the trade-offs of moving our billing service to event sourcing, step by step.", app: "code-review", pv: null },
  { prompt: "Generate five unit test cases for a password-reset flow.", app: "code-review", pv: null },
  { prompt: "Solve: how many ways can 6 distinct books be arranged on a shelf if 2 must stay together?", app: "tutor", pv: null },
];
const ERR_CODES = [["rate_limit", "HTTP 429: rate limit reached (sample)"], ["timeout", "Provider did not respond within 30s (sample)"], ["server", "HTTP 503: upstream unavailable (sample)"]] as const;

const SUPPORT_QA = [
  ["How long do refunds take?", "Refunds are processed within 5 to 7 business days after the returned item is received.", "Refund policy: Refunds are processed within 5 to 7 business days after we receive the returned item. Shipping fees are non-refundable."],
  ["Can I change my shipping address after ordering?", "Yes, you can change the address within 2 hours of placing the order from the order page.", "Address changes: Customers may edit the shipping address within 2 hours of placing an order via the order page."],
  ["Do you ship internationally?", "We ship to more than 40 countries; customs fees are paid by the buyer.", "International shipping covers over 40 countries. Import duties and customs fees are the buyer's responsibility."],
  ["What payment methods are accepted?", "We accept credit cards, PayPal and bank transfer.", "Accepted payments: major credit cards, PayPal and bank transfer for orders above 100 dollars."],
  ["How do I reset my password?", "Use the Forgot password link on the sign-in page and follow the emailed instructions.", "Password reset: select Forgot password on the sign-in page. An email with a reset link is sent and expires after 1 hour."],
  ["What is the warranty period?", "All devices include a 24 month limited warranty.", "Warranty: every device is covered by a 24 month limited warranty against manufacturing defects."],
  ["Is there a student discount?", "Students get 10 percent off with a verified student email.", "Student program: 10 percent discount for verified students using an academic email address."],
  ["How can I contact support?", "Email support or use live chat on weekdays from 9am to 6pm.", "Support is available through email and live chat, Monday to Friday, 9am to 6pm."],
] as const;
const INVOICES = [
  ["Invoice INV-2041 dated 2025-03-02, total due 1,240.50 EUR.", '{"invoice":"INV-2041","date":"2025-03-02","total":"1,240.50 EUR"}'],
  ["Rechnung INV-2042 vom 2025-03-05 Gesamtbetrag 310.00 EUR.", '{"invoice":"INV-2042","date":"2025-03-05","total":"310.00 EUR"}'],
  ["Invoice INV-2043 dated 2025-03-09, total due 89.99 USD.", '{"invoice":"INV-2043","date":"2025-03-09","total":"89.99 USD"}'],
  ["Invoice INV-2044 dated 2025-03-11, total due 5,000.00 USD.", '{"invoice":"INV-2044","date":"2025-03-11","total":"5,000.00 USD"}'],
  ["Invoice INV-2045 dated 2025-03-14, total due 42.10 GBP.", '{"invoice":"INV-2045","date":"2025-03-14","total":"42.10 GBP"}'],
  ["Invoice INV-2046 dated 2025-03-20, total due 760.00 EUR.", '{"invoice":"INV-2046","date":"2025-03-20","total":"760.00 EUR"}'],
] as const;
const TOOLS = [
  ["Where is my order 1042?", ["track_order"]], ["Refund order 1042 and email me a receipt.", ["issue_refund", "send_email"]],
  ["What is the capital of France?", []], ["Find the latest invoice for ACME and send it to billing.", ["search_invoices", "send_email"]],
] as const;

function degrade(expected: string, q: number, rand: () => number) {
  const words = expected.split(" ");
  const kept = words.filter((_, i) => i < 2 || rand() < q);
  const out = kept.join(" ");
  return rand() > q + 0.1 ? `In short: ${out} Please contact support for more details.` : out;
}

async function ins(tx: any, table: any, rows: any[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 300) n += (await tx.insert(table).values(rows.slice(i, i + 300)).onConflictDoNothing().returning({ id: table.id })).length;
  return n;
}

export interface SeedResult { models: number; executions: number; routingDecisions: number; attempts: number; spans: number; logs: number; datasets: number; evalRuns: number; evalResults: number; alerts: number; prompts: number; activity: number; profile: number }

export async function seedDemo(project: string): Promise<SeedResult> {
  const rand = rng(20240611);
  const now = Date.now();
  const todayStart = Math.floor(now / DAY) * DAY;
  const at = (daysAgo: number, hour: number, minute: number) => new Date(Math.min(todayStart - daysAgo * DAY + hour * 3_600_000 + minute * 60_000, now - Math.floor(rand() * 3_600_000) - 60_000));
  const ID = (k: string) => demoId(project, k);

  const cands: CandidateInput[] = CATALOG.map((m) => ({ provider: m.provider, model: m.model, contextWindow: m.contextWindow, qualityPrior: m.qualityScore, speedTier: m.speedTier, costTier: m.costTier, price: { inputPerMtok: PRICE[m.model][0], outputPerMtok: PRICE[m.model][1] }, evalScore: null, observed: { n: 0, successes: 0, p50LatencyMs: null }, circuit: "closed" }));
  const baselineModel = [...CATALOG].sort((a, b) => b.qualityScore - a.qualityScore)[0].model;

  const modelRows = CATALOG.map((m) => ({ id: ID(`model:${m.model}`), project, provider: m.provider, model: m.model, displayName: m.displayName, contextWindow: m.contextWindow, maxOutputTokens: m.maxOutputTokens, qualityScore: m.qualityScore, capabilities: capabilitiesOf(m), priceStatus: "illustrative", status: "active", source: "demo" as const, createdAt: at(13, 9, 0) }));
  const priceRows = CATALOG.map((m) => ({ id: ID(`price:${m.model}`), project, provider: m.provider, model: m.model, inputPerMtok: String(PRICE[m.model][0]), outputPerMtok: String(PRICE[m.model][1]), currency: "USD", effectiveFrom: EFFECTIVE, sourceUrl: null, verification: "illustrative", notes: "Illustrative demo price — not an official provider rate.", source: "demo" as const }));

  const policies = [
    { id: ID("policy:balanced"), project, name: "Balanced (adaptive)", strategy: "balanced", weights: STRATEGY_WEIGHTS.balanced, constraints: {}, adaptive: true, maxFallbacks: 2, maxRetries: 1, qualityRetry: { enabled: false, minScore: 0.6, maxRetries: 1 }, isDefault: true, source: "demo" as const },
    { id: ID("policy:cost"), project, name: "Cost saver", strategy: "custom", weights: { quality: 0.2, latency: 0.1, cost: 0.6, reliability: 0.1 }, constraints: { maxLatencyMs: 4000, requireVerifiedPricing: false }, adaptive: true, maxFallbacks: 1, maxRetries: 1, qualityRetry: { enabled: false, minScore: 0.6, maxRetries: 1 }, isDefault: false, source: "demo" as const },
  ];

  const prompts = [
    { id: ID("prompt:support"), project, name: "support-summary", description: "Summarise support tickets for agents.", source: "demo" as const },
    { id: ID("prompt:invoice"), project, name: "invoice-extractor", description: "Pull key fields from invoices as JSON.", source: "demo" as const },
  ];
  const pVersions = [
    { id: ID("pv:support:1"), project, promptId: prompts[0].id, version: 1, template: "Summarise the following support ticket in three bullet points:\n{{ticket}}", variables: ["ticket"], provider: "openai", model: "gpt-4o-mini", note: "Initial version", source: "demo" as const, createdAt: at(13, 10, 0) },
    { id: ID("pv:support:2"), project, promptId: prompts[0].id, version: 2, template: "Summarise the following support ticket in three bullet points.\nKeep a neutral tone and finish with the customer's main request.\n{{ticket}}", variables: ["ticket"], provider: "openai", model: "gpt-4o-mini", note: "Adds tone + main request", source: "demo" as const, createdAt: at(7, 10, 0) },
    { id: ID("pv:invoice:1"), project, promptId: prompts[1].id, version: 1, template: "Extract invoice, date and total from the text. Reply as JSON.\n{{text}}", variables: ["text"], provider: "gemini", model: "gemini-2.5-flash", note: "Initial version", source: "demo" as const, createdAt: at(12, 10, 0) },
  ];

  /* ───── executions with routing, attempts, spans, logs ───── */
  const execs: any[] = [], decisions: any[] = [], attempts: any[] = [], spans: any[] = [], logs: any[] = [];
  const perDay = new Map<string, { n: number; failed: number; cost: number }>();
  let n = 0;
  const addTrace = (key: string, startedAt: Date, rootDur: number, ok: boolean, app: string, extra: { classify?: Record<string, unknown>; route?: Record<string, unknown>; calls: { provider: string; model: string; latency: number; ok: boolean; kind: string; code?: string; offset: number; tokens?: [number, number] }[] }) => {
    const traceId = traceIdFor(project, key);
    const root = spanIdFor(project, `${key}:root`);
    const executionId = ID(`exec:${key}`);
    spans.push({ id: ID(`span:${key}:root`), project, traceId, spanId: root, parentSpanId: null, executionId, name: "gateway.request", kind: "server", status: ok ? "ok" : "error", startedAt, durationMs: rootDur, attributes: { app }, source: "demo" });
    if (extra.classify) spans.push({ id: ID(`span:${key}:cls`), project, traceId, spanId: spanIdFor(project, `${key}:cls`), parentSpanId: root, executionId, name: "classify", kind: "internal", status: "ok", startedAt, durationMs: 1, attributes: extra.classify, source: "demo" });
    if (extra.route) spans.push({ id: ID(`span:${key}:route`), project, traceId, spanId: spanIdFor(project, `${key}:route`), parentSpanId: root, executionId, name: "route", kind: "internal", status: "ok", startedAt, durationMs: 2, attributes: extra.route, source: "demo" });
    extra.calls.forEach((c, i) => {
      const st = new Date(startedAt.getTime() + c.offset);
      spans.push({ id: ID(`span:${key}:call${i}`), project, traceId, spanId: spanIdFor(project, `${key}:call${i}`), parentSpanId: root, executionId, name: "provider.call", kind: "client", status: c.ok ? "ok" : "error", startedAt: st, durationMs: c.latency, attributes: { provider: c.provider, model: c.model, attempt: i + 1, kind: c.kind, ...(c.code ? { "error.code": c.code } : {}) }, source: "demo" });
      logs.push({ id: ID(`log:${key}:${i}`), project, level: c.ok ? "info" : "warn", event: c.ok ? "response" : "provider_error", message: c.ok ? `${c.model} responded in ${c.latency}ms.` : `${c.model} failed (${c.code}) [sample]`, executionId, traceId, provider: c.provider, model: c.model, attributes: { attempt: i + 1, latencyMs: c.latency }, source: "demo", createdAt: st });
    });
    logs.push({ id: ID(`log:${key}:req`), project, level: "info", event: "request", message: "Request received [sample].", executionId, traceId, attributes: { app }, source: "demo", createdAt: startedAt });
    return { traceId, executionId };
  };

  for (let day = 13; day >= 0; day--) {
    const count = 3 + Math.floor(rand() * 6);
    for (let k = 0; k < count; k++, n++) {
      const tpl = TEMPLATES[Math.floor(rand() * TEMPLATES.length)];
      const cls = classifyQuery(tpl.prompt);
      const strategy = (["balanced", "quality", "speed", "cost"] as const)[Math.floor(rand() * 4)];
      const ranked = rankCandidates(cands, cls, { weights: STRATEGY_WEIGHTS[strategy], constraints: {}, adaptive: false });
      const eligible = ranked.filter((c) => !c.excluded);
      const s = rand();
      const [c0, c1] = [eligible[0], eligible[1]];
      const err = () => ERR_CODES[Math.floor(rand() * 3)];
      type Step = { c: typeof c0; kind: string; ok: boolean };
      const plan: Step[] = s < 0.8 ? [{ c: c0, kind: "initial", ok: true }]
        : s < 0.88 ? [{ c: c0, kind: "initial", ok: false }, { c: c0, kind: "retry", ok: true }]
        : s < 0.96 ? [{ c: c0, kind: "initial", ok: false }, { c: c0, kind: "retry", ok: false }, { c: c1, kind: "fallback", ok: true }]
        : [{ c: c0, kind: "initial", ok: false }, { c: c0, kind: "retry", ok: false }, { c: c1, kind: "fallback", ok: false }, { c: c1, kind: "retry", ok: false }];
      const createdAt = at(day, 8 + Math.floor(rand() * 12), Math.floor(rand() * 60));
      const key = `n${n}`;
      let offset = 0;
      const calls = plan.map((p) => {
        const code = p.ok ? undefined : err();
        const latency = p.ok ? Math.round((BASE_LATENCY[p.c.model] ?? 800) * (0.7 + rand() * 0.8)) : code![0] === "timeout" ? 9000 + Math.floor(rand() * 4000) : 300 + Math.floor(rand() * 1500);
        const row = { provider: p.c.provider, model: p.c.model, latency, ok: p.ok, kind: p.kind, code: code?.[0], msg: code?.[1], offset };
        offset += latency + (p.ok ? 0 : 250);
        return row;
      });
      const last = calls[calls.length - 1];
      const ok = last.ok;
      const inTok = 80 + Math.floor(rand() * 820), outTok = 40 + Math.floor(rand() * 660);
      const cost = ok ? computeCost({ inputTokens: inTok, outputTokens: outTok }, priceOf(last.model), { allowIllustrative: true }) : { costUsd: null, kind: "unknown" as const };
      const baseline = ok ? computeCost({ inputTokens: inTok, outputTokens: outTok }, priceOf(baselineModel), { allowIllustrative: true }).costUsd : null;
      const total = offset;
      const pvKey = tpl.pv === "support" ? (day >= 7 ? "pv:support:1" : "pv:support:2") : tpl.pv === "invoice" ? "pv:invoice:1" : null;
      const { traceId, executionId } = addTrace(key, createdAt, total, ok, tpl.app, { classify: { taskType: cls.taskType, complexity: cls.complexity, confidence: cls.confidence, signals: cls.signals }, route: { strategy, selected: `${c0.provider}/${c0.model}` }, calls });
      const dk = createdAt.toISOString().slice(0, 10);
      const dd = perDay.get(dk) ?? { n: 0, failed: 0, cost: 0 };
      dd.n++; if (!ok) dd.failed++; dd.cost += cost.costUsd ?? 0; perDay.set(dk, dd);
      execs.push({
        id: executionId, project, appName: tpl.app, traceId, provider: last.provider, model: last.model, status: ok ? "success" : "failed", strategy, taskType: cls.taskType, origin: "gateway", promptVersionId: pvKey ? ID(pvKey) : null,
        promptPreview: tpl.prompt, responsePreview: ok ? "Illustrative sample output – not produced by a real provider." : null, inputTokens: ok ? inTok : null, outputTokens: ok ? outTok : null, latencyMs: ok ? total : null, ttftMs: ok ? Math.round(last.latency * 0.25) : null,
        retryCount: plan.filter((p) => p.kind === "retry").length, fallbackUsed: plan.some((p) => p.kind === "fallback"), costUsd: costToDb(cost.costUsd), costKind: ok ? cost.kind : "unknown", errorCode: ok ? null : last.code, errorMessage: ok ? null : last.msg,
        metadata: { sample: true }, source: "demo", createdAt,
      });
      decisions.push({ id: ID(`route:${key}`), project, executionId, strategy, taskType: cls.taskType, adaptive: false, selectedProvider: last.provider, selectedModel: last.model, reason: `[Sample] ${explainDecision(c0, strategy, false, c1)}${plan.some((p) => p.kind === "fallback") ? ` Fallback to ${c1.model} after ${c0.model} failed.` : ""}`, candidates: ranked.slice(0, 6), estimatedCostUsd: typeof c0.breakdown.estCostUsd === "number" ? (c0.breakdown.estCostUsd as number).toFixed(8) : null, baselineCostUsd: costToDb(baseline), source: "demo", createdAt });
      calls.forEach((c, i) => attempts.push({ id: ID(`attempt:${key}:${i}`), project, executionId, attemptNo: i + 1, provider: c.provider, model: c.model, status: c.ok ? "success" : "failed", errorCode: c.code ?? null, errorMessage: c.msg ?? null, kind: c.kind, latencyMs: c.latency, source: "demo", createdAt: new Date(createdAt.getTime() + c.offset) }));
      if (!c0 || (!ok || plan.length > 1)) logs.push({ id: ID(`log:${key}:fb`), project, level: ok ? "warn" : "error", event: ok ? "fallback" : "response", message: ok ? `Recovered after ${plan.length - 1} failed attempt(s) [sample].` : `Execution failed after ${plan.length} attempts [sample].`, executionId, traceId, source: "demo", createdAt: new Date(createdAt.getTime() + total) });
    }
  }

  /* ───── evaluations ───── */
  const evalDatasets: any[] = [], evalVersions: any[] = [], evalCases: any[] = [], evalRuns: any[] = [], evalResults: any[] = [], evalExecs: any[] = [];
  const judge = { id: ID("judge:default"), project, name: "Default judge (demo)", provider: "anthropic", model: "claude-sonnet-4-5", rubric: DEFAULT_RUBRIC, source: "demo" as const, createdAt: at(12, 9, 30) };
  const datasets = [
    { slug: "support", name: "Support QA (grounded)", desc: "Customer-support questions with reference policy context.", cases: SUPPORT_QA.map(([i, e, c]) => ({ input: i, expectedOutput: e, referenceContext: c, tags: ["support"], metadata: null as Record<string, unknown> | null })) },
    { slug: "invoice", name: "Invoice extraction", desc: "Structured extraction from invoice text.", cases: INVOICES.map(([i, e]) => ({ input: i, expectedOutput: e, referenceContext: null, tags: ["extraction"], metadata: null as Record<string, unknown> | null })) },
    { slug: "tools", name: "Tool selection (agent)", desc: "Single-step tool planning: which tools should the agent call?", cases: TOOLS.map(([i, t]) => ({ input: i, expectedOutput: null, referenceContext: null, tags: ["agent"], metadata: { expected_tools: [...t], tools: [{ name: "track_order" }, { name: "issue_refund" }, { name: "send_email" }, { name: "search_invoices" }] } as Record<string, unknown> | null })) },
  ];
  const caseRowsFor: Record<string, any[]> = {};
  for (const d of datasets) {
    const dsId = ID(`ds:${d.slug}`), vId = ID(`dsv:${d.slug}:1`);
    const hash = sha(JSON.stringify(d.cases.map((c) => [c.input, c.expectedOutput, c.referenceContext, null, c.tags, c.metadata])));
    evalDatasets.push({ id: dsId, project, name: d.name, description: d.desc, headHash: hash, source: "demo", createdAt: at(12, 9, 45), updatedAt: at(12, 9, 45) });
    evalVersions.push({ id: vId, project, datasetId: dsId, version: 1, contentHash: hash, caseCount: d.cases.length, source: "demo", createdAt: at(11, 9, 0) });
    d.cases.forEach((c, i) => {
      const base = { project, datasetId: dsId, position: i, input: c.input, expectedOutput: c.expectedOutput, referenceContext: c.referenceContext, criteria: null, tags: c.tags, metadata: c.metadata, source: "demo" as const, createdAt: at(12, 9, 50) };
      evalCases.push({ id: ID(`case:${d.slug}:${i}:head`), versionId: null, ...base }, { id: ID(`case:${d.slug}:${i}:v1`), versionId: vId, ...base });
    });
    caseRowsFor[d.slug] = d.cases.map((c, i) => ({ id: ID(`case:${d.slug}:${i}:v1`), ...c }));
  }
  const RUNS = [
    { slug: "support", model: "gpt-4o-mini", metrics: ["answer_correctness", "lexical_similarity", "groundedness", "relevance", "faithfulness"], day: 6, errorCase: 2 },
    { slug: "support", model: "claude-sonnet-4-5", metrics: ["answer_correctness", "lexical_similarity", "groundedness", "relevance", "faithfulness"], day: 6, errorCase: -1 },
    { slug: "support", model: "gemini-2.5-flash", metrics: ["answer_correctness", "lexical_similarity", "groundedness", "relevance", "faithfulness"], day: 5, errorCase: -1 },
    { slug: "invoice", model: "gemini-2.5-flash", metrics: ["answer_correctness", "lexical_similarity", "relevance"], day: 4, errorCase: -1 },
    { slug: "tools", model: "claude-sonnet-4-5", metrics: ["tool_selection"], day: 3, errorCase: -1 },
  ];
  const runIds: string[] = [];
  for (const [ri, r] of RUNS.entries()) {
    const runKey = `run:${ri}`;
    const meta = CATALOG.find((m) => m.model === r.model)!;
    const ds = datasets.find((d) => d.slug === r.slug)!;
    const runId = ID(runKey);
    const started = at(r.day, 10, ri * 7);
    const usesJudge = r.metrics.some((m) => ["relevance", "faithfulness"].includes(m));
    runIds.push(runId);
    evalRuns.push({ id: runId, project, name: `${ds.name} · ${meta.displayName}`, datasetId: ID(`ds:${r.slug}`), datasetVersionId: ID(`dsv:${r.slug}:1`), targetProvider: meta.provider, targetModel: r.model, judgeId: usesJudge ? judge.id : null, metrics: r.metrics, config: { concurrency: 2, maxRetries: 1, temperature: 0 }, status: "completed", total: ds.cases.length, completed: ds.cases.length, failed: r.errorCase >= 0 ? 1 : 0, startedAt: started, finishedAt: new Date(started.getTime() + 60_000), heartbeatAt: new Date(started.getTime() + 60_000), source: "demo", createdAt: started });
    caseRowsFor[r.slug].forEach((c, i) => {
      const key = `eval:${ri}:${i}`;
      const isErr = i === r.errorCase;
      const q = QUALITY[r.model];
      let output: string | null = null;
      if (!isErr) {
        if (r.slug === "tools") { const exp = (c.metadata?.expected_tools as string[]) ?? []; const wrong = rand() < 0.3; const names = wrong ? [...exp.slice(0, -1), "search_invoices"] : exp; output = JSON.stringify({ tool_calls: names.map((name) => ({ name, arguments: {} })) }); }
        else output = degrade(c.expectedOutput!, q, rand);
      }
      const scores: Record<string, any> = {};
      if (output) {
        for (const m of r.metrics) {
          const d = scoreDeterministic(m, output, { input: c.input, expectedOutput: c.expectedOutput, referenceContext: c.referenceContext, metadata: c.metadata });
          if (d) scores[m] = { score: d.score, method: d.method, ...(d.reasoning ? { reasoning: d.reasoning } : {}) };
        }
        const f1 = scores.answer_correctness?.score ?? 0.7;
        for (const m of r.metrics.filter((x) => x === "relevance" || x === "faithfulness")) {
          const v = Math.min(1, Math.max(0, 0.3 + f1 * 0.65 + (rand() - 0.5) * 0.1));
          scores[m] = { score: Math.round(v * 100) / 100, method: `LLM judge (${judge.provider}/${judge.model}). Sample judgement.`, reasoning: `[Sample judgement] ${v >= PASS_THRESHOLD ? "Response addresses the question with minor omissions." : "Response omits key details from the reference."}`, failureCategories: v >= PASS_THRESHOLD ? [] : ["incomplete"] };
        }
      }
      const nums = Object.values(scores).map((s: any) => s.score).filter((x: any) => x != null) as number[];
      const overall = mean(nums);
      const status = isErr ? "error" : overall != null && overall < PASS_THRESHOLD ? "failed" : "passed";
      const inTok = 120 + Math.floor(rand() * 300), outTok = 30 + Math.floor(rand() * 160);
      const latency = Math.round(BASE_LATENCY[r.model] * (0.7 + rand() * 0.8));
      const cost = isErr ? { costUsd: null, kind: "unknown" as const } : computeCost({ inputTokens: inTok, outputTokens: outTok }, priceOf(r.model), { allowIllustrative: true });
      const createdAt = new Date(started.getTime() + i * 5000);
      const { traceId, executionId } = addTrace(key, createdAt, isErr ? 1200 : latency, !isErr, `eval:${ds.name}`, { calls: [{ provider: meta.provider, model: r.model, latency: isErr ? 1200 : latency, ok: !isErr, kind: "initial", code: isErr ? "rate_limit" : undefined, offset: 0 }] });
      spans.push({ id: ID(`span:${key}:eval`), project, traceId, spanId: spanIdFor(project, `${key}:eval`), parentSpanId: null, executionId, name: "evaluation", kind: "internal", status: status === "passed" ? "ok" : "error", startedAt: createdAt, durationMs: 0, attributes: { runId, overall, status }, source: "demo" });
      evalExecs.push({ id: executionId, project, appName: `eval:${ds.name}`, traceId, provider: meta.provider, model: r.model, status: isErr ? "failed" : "success", strategy: "pinned", taskType: "qa", origin: "evaluation", promptPreview: c.input, responsePreview: output, inputTokens: isErr ? null : inTok, outputTokens: isErr ? null : outTok, latencyMs: isErr ? null : latency, costUsd: costToDb(cost.costUsd), costKind: cost.kind, errorCode: isErr ? "rate_limit" : null, errorMessage: isErr ? "HTTP 429: rate limit reached (sample)" : null, metadata: { runId, caseId: c.id, sample: true }, source: "demo", createdAt });
      evalResults.push({ id: ID(`result:${ri}:${i}`), project, runId, caseId: c.id, executionId, status, output, scores, overallScore: overall, latencyMs: isErr ? null : latency, inputTokens: isErr ? null : inTok, outputTokens: isErr ? null : outTok, costUsd: costToDb(cost.costUsd), costKind: cost.kind, error: isErr ? "HTTP 429: rate limit reached (sample)" : null, attempts: isErr ? 2 : 1, source: "demo", createdAt });
    });
  }

  /* ───── alerts derived from the seeded rows ───── */
  const days = [...perDay.entries()].filter(([, v]) => v.n >= 5).sort((a, b) => b[1].failed / b[1].n - a[1].failed / a[1].n);
  const costDays = [...perDay.entries()].sort((a, b) => b[1].cost - a[1].cost);
  const avgCost = mean([...perDay.values()].map((v) => v.cost)) ?? 0;
  const rules = [
    { id: ID("rule:err"), project, name: "Error rate above 20%", kind: "error_rate", threshold: 0.2, windowMinutes: 1440, minSamples: 5, enabled: true, source: "demo" as const },
    { id: ID("rule:cost"), project, name: "Cost spike (1.5× daily average)", kind: "cost_spike", threshold: 1.5, windowMinutes: 1440, minSamples: 5, enabled: true, source: "demo" as const },
  ];
  const alerts: any[] = [];
  if (days[0] && days[0][1].failed > 0) alerts.push({ id: ID("alert:err"), project, ruleId: rules[0].id, kind: "error_rate", severity: "warning", message: `[Sample] Error rate ${((days[0][1].failed / days[0][1].n) * 100).toFixed(0)}% (${days[0][1].failed}/${days[0][1].n}) on ${days[0][0]}.`, details: { day: days[0][0], failed: days[0][1].failed, total: days[0][1].n }, dedupeKey: `demo:err:${days[0][0]}`, status: "acknowledged", acknowledgedBy: "demo", acknowledgedAt: new Date(`${days[0][0]}T23:00:00Z`), source: "demo", createdAt: new Date(`${days[0][0]}T22:00:00Z`) });
  if (costDays[0] && avgCost > 0 && costDays[0][1].cost >= avgCost * 1.5) alerts.push({ id: ID("alert:cost"), project, ruleId: rules[1].id, kind: "cost_spike", severity: "warning", message: `[Sample] Cost on ${costDays[0][0]} was ${(costDays[0][1].cost / avgCost).toFixed(1)}× the 14-day daily average (illustrative prices).`, details: { day: costDays[0][0], cost: costDays[0][1].cost, avg: avgCost }, dedupeKey: `demo:cost:${costDays[0][0]}`, status: "open", source: "demo", createdAt: new Date(`${costDays[0][0]}T23:00:00Z`) });

  const activity: any[] = [
    ...CATALOG.map((m, i) => ({ id: ID(`activity:model:${m.model}`), project, type: "model.deployed", actor: "system", message: `[Sample] Registered ${m.displayName} (${m.provider}/${m.model}).`, metadata: { provider: m.provider, model: m.model }, source: "demo", createdAt: at(13, 9, i) })),
    { id: ID("activity:policy"), project, type: "routing.policy_saved", actor: "system", message: "[Sample] Default routing policy set to “Balanced (adaptive)”.", metadata: null, source: "demo", createdAt: at(10, 11, 30) },
    { id: ID("activity:pricing"), project, type: "pricing.updated", actor: "system", message: "[Sample] Illustrative prices loaded for demo models (not official rates).", metadata: null, source: "demo", createdAt: at(9, 14, 5) },
    { id: ID("activity:ds"), project, type: "dataset.created", actor: "system", message: "[Sample] Datasets created: Support QA, Invoice extraction, Tool selection.", metadata: null, source: "demo", createdAt: at(12, 9, 45) },
  ];

  const c = await db.transaction(async (tx) => {
    const r = {
      models: await ins(tx, nxModels, modelRows), prices: await ins(tx, nxModelPricing, priceRows), policies: await ins(tx, nxRoutingPolicies, policies),
      prompts: await ins(tx, nxPrompts, prompts), pv: await ins(tx, nxPromptVersions, pVersions),
      executions: await ins(tx, nxExecutions, [...execs, ...evalExecs]),
      decisions: await ins(tx, nxRoutingDecisions, decisions), attempts: await ins(tx, nxExecutionAttempts, attempts), spans: await ins(tx, nxSpans, spans), logs: await ins(tx, nxLogs, logs),
      judge: await ins(tx, nxEvalJudges, [judge]), datasets: await ins(tx, nxEvalDatasets, evalDatasets), versions: await ins(tx, nxEvalDatasetVersions, evalVersions), cases: await ins(tx, nxEvalCases, evalCases),
      runs: new Set<string>(), results: 0, rules: await ins(tx, nxAlertRules, rules), alerts: await ins(tx, nxAlerts, alerts), activity: await ins(tx, nxActivity, activity),
      profile: (await tx.insert(nxProfiles).values({ project, ...FOUNDER_PROFILE }).onConflictDoNothing().returning({ id: nxProfiles.id })).length,
    };
    for (const run of evalRuns) if ((await tx.insert(nxEvalRuns).values(run).onConflictDoNothing().returning({ id: nxEvalRuns.id })).length) r.runs.add(run.id);
    r.results = await ins(tx, nxEvalResults, evalResults);
    return r;
  });
  for (const id of c.runs) await finalizeRun(id); // summaries + per-metric aggregates computed from the rows just inserted

  const result: SeedResult = { models: c.models, executions: c.executions, routingDecisions: c.decisions, attempts: c.attempts, spans: c.spans, logs: c.logs, datasets: c.datasets, evalRuns: c.runs.size, evalResults: c.results, alerts: c.alerts, prompts: c.prompts, activity: c.activity, profile: c.profile };
  if (c.models + c.executions + c.datasets + c.profile > 0) {
    await db.insert(nxActivity).values({ project, type: "demo_data.seeded", actor: "seed", message: `Loaded sample data: ${c.executions} executions, ${c.decisions} routing decisions, ${c.datasets} datasets, ${c.runs.size} evaluation runs.`, metadata: { ...result }, source: "live" });
  }
  return result;
}

/** Removes ONLY rows flagged source = 'demo' for this workspace. Live rows, credentials and the profile are untouched. */
export async function clearDemo(project: string) {
  return db.transaction(async (tx) => {
    const del = async (t: any) => (await tx.delete(t).where(and(eq(t.project, project), eq(t.source, "demo"))).returning({ id: t.id })).length;
    const datasets = await del(nxEvalDatasets); // cascades versions, cases, runs, results, metrics
    const judges = await del(nxEvalJudges);
    const prompts = await del(nxPrompts); // cascades versions
    const alerts = await del(nxAlerts);
    const rules = await del(nxAlertRules);
    const pricing = await del(nxModelPricing);
    const policies = await del(nxRoutingPolicies);
    const executions = await del(nxExecutions); // cascades attempts, decisions, spans, logs
    const activity = await del(nxActivity);
    const models = await del(nxModels);
    const result = { datasets, judges, prompts, alerts, rules, pricing, policies, executions, activity, models };
    await tx.insert(nxActivity).values({ project, type: "demo_data.cleared", actor: "seed", message: `Removed sample data: ${executions} executions, ${datasets} datasets, ${models} models.`, metadata: result, source: "live" });
    return result;
  });
}
