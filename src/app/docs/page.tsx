import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Developer docs — NexusAI" };

const ENDPOINTS: [string, string, string, string][] = [
  ["POST", "/api/v1/executions", "executions:write", "Route + execute through the unified pipeline (classify → rank → call → retry/fallback → record). Supports Idempotency-Key and W3C traceparent."],
  ["POST", "/api/v1/ingest", "executions:write", "Record an execution that happened in your own app (tokens, latency, status, spans). Cost is computed from verified pricing or taken from `costUsd`."],
  ["POST", "/api/v1/executions/:id/scores", "executions:write", "Attach a custom evaluation score (0–1) to an execution."],
  ["GET", "/api/v1/executions", "executions:read", "Explorer: q, from, to, provider, model, status, app, traceId, executionId, sort, dir, page, pageSize, mode=live|demo."],
  ["GET", "/api/v1/executions/:id", "executions:read", "Execution with attempts, routing decision, spans, logs and evaluation results."],
  ["GET", "/api/v1/traces · /traces/:id · /logs", "executions:read", "Trace list/detail (OpenTelemetry-style ids) and structured logs with filters."],
  ["GET", "/api/v1/overview · /metrics · /costs", "metrics:read", "Aggregations computed in SQL (range=1h|24h|7d|30d)."],
  ["POST", "/api/v1/evaluations", "evaluations:write", "Start an asynchronous evaluation run (returns 202). Poll GET /api/v1/evaluations/:id."],
  ["GET", "/api/v1/evaluations · /evaluations/:id · /evaluations/compare?a=&b= · /evaluations/:id/export", "metrics:read", "Runs, reports, paired comparison, CSV export."],
  ["*", "/api/v1/datasets · /judges · /prompts · /routing/* · /alerts · /alert-rules · /pricing · /providers · /models · /members · /keys · /workspace", "session", "Console endpoints (cookie session, role-based). Not available to API keys."],
];

const CODES: [string, string][] = [
  ["400 validation_error / invalid_json / invalid_filter", "Request body or query failed validation. `error` explains the first problem."],
  ["401 unauthenticated / invalid_api_key", "Missing session or unknown/revoked key."],
  ["403 forbidden / insufficient_scope / csrf", "Role too low, key lacks the scope, or a cross-origin cookie request was blocked."],
  ["404 not_found", "Resource does not exist in your workspace (cross-tenant ids look identical to missing ones)."],
  ["409 conflict / no_provider", "Duplicate name, or no provider is connected for the request."],
  ["413 payload_too_large", "Body exceeds 2 MB (6 MB for dataset import)."],
  ["422 no_eligible_model", "The routing policy excluded every candidate. `error` lists why."],
  ["429 rate_limited", "Per-key (default 240/min) or per-session limit. Honour `Retry-After`."],
  ["5xx internal_error / server_misconfigured", "Includes `requestId`; match it in server logs."],
];

const code = "overflow-auto rounded-xl bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100";

export default function Docs() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <Link href="/" className="text-3xl font-bold tracking-tighter">nx<span className="text-gold">.</span></Link>
      <h1 className="headline mt-8 text-6xl">Developer docs</h1>
      <p className="mt-3 text-lg text-neutral-600">Connect an AI application to NexusAI: observe every execution, evaluate outputs, and let the router choose models.</p>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">1 · Authentication</h2>
      <p className="mt-2 text-neutral-700">Create a key in <b>Settings → API keys</b> with the scopes you need. Send it as a bearer token. Keys are hashed at rest, rate-limited, revocable and rotatable. The secret is shown once.</p>
      <pre className={`${code} mt-3`}>{`curl -X POST $NEXUSAI_BASE_URL/api/v1/ingest \\
  -H "Authorization: Bearer $NEXUSAI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: 6f2c1b52-job-9001" \\
  -d '{"app":"my-ai-app","provider":"openai","model":"gpt-4o-mini","status":"success",
       "inputTokens":812,"outputTokens":240,"latencyMs":1310}'`}</pre>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">2 · TypeScript SDK</h2>
      <p className="mt-2 text-neutral-700">Zero dependencies; source in <code>src/sdk/index.ts</code> (copy it into your project or publish it from this repo). Telemetry is best-effort and never throws into your app. Prompt/response text is sent only with <code>captureContent: true</code>.</p>
      <pre className={`${code} mt-3`}>{`import { NexusAI } from "./nexusai";

const nexus = new NexusAI({
  apiKey: process.env.NEXUSAI_API_KEY!,
  baseURL: process.env.NEXUSAI_BASE_URL!,   // e.g. https://nexus.example.com
  project: "my-ai-app",
  captureContent: false,                    // metadata only (default)
});

// Observe a call you make yourself
const text = await nexus.observe(
  { provider: "openai", model: "gpt-4o-mini", input: prompt },
  async (ctx) => {
    const r = await ctx.span("llm", () => openai.chat.completions.create({ model: "gpt-4o-mini", messages }));
    return { result: r.choices[0].message.content!, output: r.choices[0].message.content!,
             usage: { inputTokens: r.usage?.prompt_tokens, outputTokens: r.usage?.completion_tokens } };
  });

// …or let NexusAI route + execute with your stored provider keys
const out = await nexus.run({ prompt: "Explain machine learning", strategy: "balanced" });
await nexus.score(out.id, { metric: "helpfulness", score: 0.9, reasoning: "reviewed by a human" });`}</pre>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">3 · Endpoints</h2>
      <p className="mt-2 text-neutral-700">All endpoints are versioned under <code>/api/v1</code>, return JSON, and are workspace-scoped. List endpoints paginate with <code>page</code> / <code>pageSize</code>. Add <code>?mode=demo</code> to read the isolated sample data.</p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-black/10"><table className="w-full text-left text-sm"><thead className="bg-neutral-50"><tr><th className="p-3">Method</th><th className="p-3">Path</th><th className="p-3">Scope</th><th className="p-3">Description</th></tr></thead><tbody>
        {ENDPOINTS.map(([m, p, s, d]) => <tr key={p} className="border-t border-black/5 align-top"><td className="p-3 font-mono text-xs">{m}</td><td className="p-3 font-mono text-xs">{p}</td><td className="p-3 text-xs">{s}</td><td className="p-3 text-neutral-700">{d}</td></tr>)}
      </tbody></table></div>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">4 · Errors</h2>
      <p className="mt-2 text-neutral-700">Every error is <code>{`{ "error": "human message", "code": "machine_code" }`}</code> with an <code>x-request-id</code> header.</p>
      <ul className="mt-3 space-y-2 text-sm">{CODES.map(([c, d]) => <li key={c}><code className="font-mono text-xs">{c}</code> — {d}</li>)}</ul>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">5 · Rate limits, idempotency, tracing</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-neutral-700"><li>API keys: 240 requests/minute (<code>NX_API_RATE_LIMIT</code>); sessions: 900/minute; login: 10 attempts / 15 min per IP + email. Limits are per server instance.</li><li>Send <code>Idempotency-Key</code> (8–120 chars) on POST /executions and /ingest; a retry returns the original record with <code>replayed: true</code>.</li><li>Send a W3C <code>traceparent</code> header to attach NexusAI spans to your trace.</li></ul>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">6 · Webhooks</h2>
      <p className="mt-2 text-neutral-700"><b>Not implemented.</b> Alerts are available by polling <code>GET /api/v1/alerts</code> (session) and appear in the console. Webhook subscriptions are on the roadmap.</p>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">7 · What is and isn&apos;t measured</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-neutral-700"><li>Cost appears only when a <b>verified</b> price exists (or the caller reports it). Otherwise it is shown as unknown.</li><li>Time-to-first-token is recorded for ingested events and for gateway calls with <code>stream: true</code>; the streaming path has not been verified against live providers.</li><li>LLM-judge scores are model opinions, not ground truth; reports show the evaluator, rubric and limitations.</li><li>Agent evaluation currently covers single-step tool selection; multi-step tool execution is not supported.</li></ul>
    </main>
  );
}
