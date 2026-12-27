/** SDK ↔ real server test: BASE_URL=http://localhost:3000 npx tsx tests/sdk.e2e.ts */
import assert from "node:assert/strict";
import { NexusAI, NexusAIError } from "../src/sdk";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const stamp = Date.now();

// Telemetry delivery is explicitly asynchronous. Poll for the observable
// result instead of assuming every host/database will persist it in 800ms.
async function waitFor<T>(read: () => Promise<T>, ready: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!ready(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    value = await read();
  }
  return value; // Existing assertions retain the expected results.
}

async function main() {
  const su = await fetch(`${BASE}/api/v1/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "SDK", email: `sdk${stamp}@example.com`, password: "sdk-test-password-1" }) });
  assert.equal(su.status, 201);
  const cookie = (su.headers.getSetCookie() ?? []).map((c) => c.split(";")[0]).join("; ");
  const kr = await fetch(`${BASE}/api/v1/keys`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "sdk", scopes: ["executions:write", "executions:read"] }) });
  const { secret } = (await kr.json()) as { secret: string };

  const errors: Error[] = [];
  const nexus = new NexusAI({ apiKey: secret, baseURL: BASE, project: "sdk-app", onError: (e) => errors.push(e) });

  const out = await nexus.observe({ provider: "openai", model: "gpt-4o-mini", input: "hi" }, async (ctx) => {
    const text = await ctx.span("fake-llm", async () => { await new Promise((r) => setTimeout(r, 30)); return "hello"; });
    return { result: text, output: text, usage: { inputTokens: 12, outputTokens: 3 } };
  });
  assert.equal(out, "hello");

  await assert.rejects(nexus.observe({ provider: "openai", model: "gpt-4o-mini" }, async () => { throw Object.assign(new Error("upstream exploded"), { code: "server" }); }), /upstream exploded/);

  const chunks: string[] = [];
  for await (const c of nexus.observeStream({ provider: "anthropic", model: "claude-sonnet-4-5" }, async function* () { yield "a"; await new Promise((r) => setTimeout(r, 20)); yield "b"; }, () => ({ inputTokens: 1, outputTokens: 2 }))) chunks.push(c);
  assert.deepEqual(chunks, ["a", "b"]);

  const list = (await waitFor(
    () => nexus.listExecutions({ app: "sdk-app", mode: "live" }),
    (result) => result.total >= 3 || errors.length > 0,
  )) as { items: { id: string; status: string; latencyMs: number | null; ttftMs: number | null; promptPreview: string; errorCode: string | null }[]; total: number };
  assert.equal(errors.length, 0);
  assert.equal(list.total, 3);
  const ok = list.items.find((i) => i.status === "success" && i.ttftMs == null)!;
  assert.ok(ok.latencyMs! >= 30, "latency measured by the SDK");
  assert.equal(ok.promptPreview, "", "content is not sent unless captureContent is enabled");
  assert.ok(list.items.some((i) => i.status === "failed" && i.errorCode === "server"));
  assert.ok(list.items.some((i) => i.ttftMs != null), "stream TTFT recorded");
  const sc = await nexus.score(ok.id, { metric: "helpfulness", score: 0.8, reasoning: "sdk test" });
  assert.ok(sc.id);
  await assert.rejects(nexus.score(ok.id, { metric: "m", score: 7 }), (e) => e instanceof NexusAIError && e.status === 400);
  const bad = new NexusAI({ apiKey: "nx_live_wrong", baseURL: BASE });
  await assert.rejects(bad.listExecutions(), (e) => e instanceof NexusAIError && e.status === 401);
  // telemetry failures never break the host app
  const down = new NexusAI({ apiKey: secret, baseURL: "http://127.0.0.1:9", onError: (e) => errors.push(e), timeoutMs: 500 });
  assert.equal(await down.observe({ provider: "p", model: "m" }, async () => ({ result: 42 })), 42);
  await waitFor(async () => errors.length, (count) => count >= 1);
  assert.equal(errors.length, 1);
  console.log("SDK e2e passed");
}
main().catch((e) => { console.error(e); process.exit(1); });
