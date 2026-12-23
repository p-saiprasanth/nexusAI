import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyQuery } from "../src/engine/classify";
import { computeCost, pickEffective } from "../src/engine/cost";
import { parseJudgeReply } from "../src/engine/judge";
import { lexicalSimilarity, scoreDeterministic, tokenF1, toolSelectionScore } from "../src/engine/metrics";
import { parseDataset } from "../src/engine/dataset-parse";
import { redactText, scrubAttributes } from "../src/engine/redact";
import { STRATEGY_WEIGHTS, backoffMs, circuitNext, circuitView, rankCandidates, type CandidateInput } from "../src/engine/scoring";
import { decryptSecret, encryptSecret } from "../src/crypto";
import { ProviderError, callProvider, normalizeHttpError } from "../src/providers";
import { parseTraceparent } from "../src/services/telemetry";

const cand = (o: Partial<CandidateInput> & { model: string }): CandidateInput => ({
  provider: "p", contextWindow: 100_000, qualityPrior: 80, speedTier: 3, costTier: 3, price: null, evalScore: null, observed: { n: 0, successes: 0, p50LatencyMs: null }, circuit: "closed", ...o,
});
const req = { estInputTokens: 500, estOutputTokens: 300, taskType: "qa" };
const cfg = (s: keyof typeof STRATEGY_WEIGHTS, adaptive = true) => ({ weights: STRATEGY_WEIGHTS[s], constraints: {}, adaptive });

test("cost: formula, cached tokens, and refusal to fabricate", () => {
  const price = { inputPerMtok: 2, outputPerMtok: 10, cachedInputPerMtok: 0.5, verification: "verified" as const };
  const r = computeCost({ inputTokens: 1000, outputTokens: 500, cachedInputTokens: 400 }, price);
  assert.equal(r.kind, "estimated");
  assert.ok(Math.abs(r.costUsd! - (600 * 2 + 400 * 0.5 + 500 * 10) / 1e6) < 1e-12);
  assert.deepEqual(computeCost({ inputTokens: 1, outputTokens: 1 }, { ...price, verification: "unverified" }), { costUsd: null, kind: "unknown" });
  assert.equal(computeCost({ inputTokens: 1, outputTokens: 1 }, { ...price, verification: "illustrative" }).costUsd, null);
  assert.equal(computeCost({ inputTokens: 1, outputTokens: 1 }, { ...price, verification: "illustrative" }, { allowIllustrative: true }).kind, "illustrative");
  assert.equal(computeCost({ inputTokens: null, outputTokens: 5 }, price).costUsd, null);
  assert.equal(computeCost({ inputTokens: 1, outputTokens: 1 }, null).kind, "unknown");
});

test("pricing: effective-date selection", () => {
  const rows = [{ effectiveFrom: new Date("2025-01-01"), v: 1 }, { effectiveFrom: new Date("2025-06-01"), v: 2 }];
  assert.equal(pickEffective(rows, new Date("2025-03-01"))?.v, 1);
  assert.equal(pickEffective(rows, new Date("2025-07-01"))?.v, 2);
  assert.equal(pickEffective(rows, new Date("2024-01-01")), null);
});

test("classifier: task types, long context, signals", () => {
  assert.equal(classifyQuery("Summarise this article in 3 bullet points").taskType, "summarization");
  assert.equal(classifyQuery("Fix this TypeScript bug: ```const a = 1```").taskType, "coding");
  assert.equal(classifyQuery("Classify the sentiment of this review").taskType, "classification");
  assert.equal(classifyQuery("What is the capital of France?").taskType, "qa");
  assert.equal(classifyQuery("x".repeat(60_000)).taskType, "long_context");
  const c = classifyQuery("Analyze the trade-offs step by step");
  assert.equal(c.needsReasoning, true);
  assert.ok(c.signals.length > 0);
  assert.equal(classifyQuery("Write a report", { longContextTokens: 12000, extraRules: [{ pattern: "report", taskType: "creative" }] }).taskType, "creative");
});

test("routing: strategies pick different winners from the same candidates", () => {
  const cheap = cand({ model: "cheap", qualityPrior: 60, speedTier: 3, price: { inputPerMtok: 0.1, outputPerMtok: 0.2 } });
  const fast = cand({ model: "fast", qualityPrior: 70, speedTier: 5, price: { inputPerMtok: 1, outputPerMtok: 2 } });
  const smart = cand({ model: "smart", qualityPrior: 95, speedTier: 2, price: { inputPerMtok: 5, outputPerMtok: 15 } });
  const top = (s: keyof typeof STRATEGY_WEIGHTS) => rankCandidates([cheap, fast, smart], req, cfg(s))[0].model;
  assert.equal(top("quality"), "smart");
  assert.equal(top("speed"), "fast");
  assert.equal(top("cost"), "cheap");
  const ranked = rankCandidates([cheap, fast, smart], req, cfg("balanced"));
  assert.ok(ranked.every((c) => c.breakdown.quality !== undefined) && ranked[0].score >= ranked[1].score);
});

test("routing: measured history only matters when adaptive is on", () => {
  const a = cand({ model: "a", qualityPrior: 80, observed: { n: 50, successes: 20, p50LatencyMs: 4000 } }); // measured to be unreliable and slow
  const b = cand({ model: "b", qualityPrior: 78, observed: { n: 50, successes: 49, p50LatencyMs: 500 } });
  assert.equal(rankCandidates([a, b], req, cfg("balanced", true))[0].model, "b");
  assert.equal(rankCandidates([a, b], req, cfg("balanced", false))[0].model, "a");
  const withEval = rankCandidates([cand({ model: "x", qualityPrior: 70, evalScore: { avg: 0.99, n: 20 } }), cand({ model: "y", qualityPrior: 75 })], req, cfg("quality", true));
  assert.equal(withEval[0].model, "x");
});

test("routing: constraints, context window and circuit breaker exclusions", () => {
  const small = cand({ model: "small", contextWindow: 500 });
  const open = cand({ model: "open", circuit: "open" });
  const ok = cand({ model: "ok" });
  const ranked = rankCandidates([small, open, ok], req, cfg("balanced"));
  assert.equal(ranked[0].model, "ok");
  assert.match(ranked.find((c) => c.model === "small")!.excluded!, /context window/);
  assert.match(ranked.find((c) => c.model === "open")!.excluded!, /circuit/);
  const onlyOpen = rankCandidates([open], req, cfg("balanced"));
  assert.equal(onlyOpen[0].excluded, undefined, "if every circuit is open we still try rather than fail closed");
  const pol = rankCandidates([ok, cand({ model: "pricey", price: { inputPerMtok: 50, outputPerMtok: 50 } })], req, { ...cfg("balanced"), constraints: { maxInputPricePerMtok: 10, requireVerifiedPricing: true } });
  assert.ok(pol.every((c) => c.excluded));
});

test("circuit breaker state machine and backoff", () => {
  let s = circuitNext(null, false);
  s = circuitNext(s, false);
  assert.equal(s.state, "closed");
  s = circuitNext(s, false);
  assert.equal(s.state, "open");
  assert.equal(circuitView(s, new Date(Date.now() + 61_000)), "half_open");
  assert.equal(circuitNext(s, true).state, "closed");
  assert.equal(circuitNext({ ...s, openedAt: new Date(Date.now() - 61_000) }, false).state, "open", "failed probe re-opens");
  assert.ok(backoffMs(0, 250, 4000, () => 0) < backoffMs(3, 250, 4000, () => 0));
  assert.ok(backoffMs(20, 250, 4000, () => 1) <= 4000);
});

test("redaction: secrets always removed; pii and full modes", () => {
  const t = "mail bob@example.com key sk-abcdefghijklmnopqrstuvwx and Bearer abcdefghijklmnop1234 call +1 415 555 2671";
  const pii = redactText(t, "pii")!;
  assert.ok(!pii.includes("bob@example.com") && !pii.includes("sk-abc") && !pii.includes("Bearer abc") && !pii.includes("555 2671"));
  const none = redactText(t, "none")!;
  assert.ok(none.includes("bob@example.com") && !none.includes("sk-abc"), "secrets scrubbed even when redaction is off");
  assert.match(redactText(t, "full")!, /^\[redacted: \d+ chars\]$/);
  const attrs = scrubAttributes({ authorization: "Bearer x", nested: { apiKey: "k", ok: 1 }, list: ["sk-abcdefghijklmnopqrstuvwx"] });
  assert.equal(attrs.authorization, "[redacted]");
  assert.equal(attrs.nested.apiKey, "[redacted]");
  assert.equal(attrs.list[0], "[secret]");
});

test("metrics: token F1, lexical similarity, groundedness, tool selection", () => {
  assert.equal(tokenF1("Paris is the capital", "paris is the capital!"), 1);
  assert.ok(tokenF1("Paris", "Paris is the capital of France") < 0.5);
  assert.equal(tokenF1("banana", "apple"), 0);
  assert.ok(lexicalSimilarity("the cat sat on the mat", "the cat sat on the mat") > 0.999);
  assert.ok(lexicalSimilarity("alpha beta", "gamma delta") === 0);
  const g = scoreDeterministic("groundedness", "Refunds take five business days", { input: "q", expectedOutput: null, referenceContext: "Refunds are processed within five business days", metadata: null })!;
  assert.ok(g.score! >= 0.75);
  assert.equal(scoreDeterministic("groundedness", "x", { input: "q", expectedOutput: null, referenceContext: null, metadata: null }), null, "missing inputs are skipped, never faked");
  assert.equal(toolSelectionScore('{"tool_calls":[{"name":"a"},{"name":"b"}]}', ["a", "b"]).score, 1);
  assert.ok(toolSelectionScore('```json\n{"tool_calls":[{"name":"a"},{"name":"zzz"}]}\n```', ["a"]).score < 1);
  assert.equal(toolSelectionScore("not json", ["a"]).score, 0);
  assert.equal(toolSelectionScore('{"tool_calls":[]}', []).score, 1);
});

test("judge: strict schema validation and malformed replies", () => {
  const good = '```json\n{"metrics":{"relevance":{"score":0.8,"reasoning":"ok","failure_categories":[]}}}\n```';
  assert.equal(parseJudgeReply(good, ["relevance"]).ok, true);
  assert.equal(parseJudgeReply("Sure! 8/10", ["relevance"]).ok, false);
  assert.equal(parseJudgeReply('{"metrics":{"relevance":{"score":1.7,"reasoning":"x"}}}', ["relevance"]).ok, false, "out-of-range score");
  assert.equal(parseJudgeReply('{"metrics":{"relevance":{"score":0.5,"reasoning":"x"}}}', ["relevance", "faithfulness"]).ok, false, "missing metric");
});

test("dataset parsing: csv (quotes), jsonl, json and error reporting", () => {
  const csv = 'question,answer,context,tags,expected_tools\n"What, exactly?","A ""quoted"" answer","ctx","a;b","x;y"\n,missing input,,,\n';
  const r = parseDataset("csv", csv);
  assert.equal(r.cases.length, 1);
  assert.equal(r.cases[0].input, "What, exactly?");
  assert.equal(r.cases[0].expectedOutput, 'A "quoted" answer');
  assert.deepEqual(r.cases[0].tags, ["a", "b"]);
  assert.deepEqual(r.cases[0].metadata, { expected_tools: ["x", "y"] });
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].line, 3);
  const j = parseDataset("jsonl", '{"input":"a","expected_output":"b"}\nnot json\n{"nope":1}');
  assert.equal(j.cases.length, 1);
  assert.equal(j.errors.length, 2);
  assert.equal(parseDataset("json", '{"cases":[{"prompt":"p"}]}').cases[0].input, "p");
  assert.equal(parseDataset("json", "{").errors.length, 1);
  assert.match(parseDataset("csv", "").errors[0].message, /empty/i);
});

test("crypto: AES-GCM round trip, tamper detection, legacy + rotation", async () => {
  process.env.NX_ENCRYPTION_KEY = "unit-test-key-aaaaaaaaaaaaaaaaaaaa";
  const enc = encryptSecret("sk-super-secret");
  assert.ok(enc.startsWith("v2.") && !enc.includes("super"));
  assert.equal(decryptSecret(enc), "sk-super-secret");
  assert.notEqual(encryptSecret("sk-super-secret"), enc, "random IV");
  const parts = enc.split(".");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => decryptSecret(parts.join(".")));
  process.env.NX_ENCRYPTION_KEY_PREVIOUS = process.env.NX_ENCRYPTION_KEY;
  process.env.NX_ENCRYPTION_KEY = "rotated-key-bbbbbbbbbbbbbbbbbbbbbbbb";
  assert.equal(decryptSecret(enc), "sk-super-secret", "old key still decrypts during rotation");
  delete process.env.NX_ENCRYPTION_KEY_PREVIOUS;
  assert.throws(() => decryptSecret(enc));
});

test("providers: error normalisation and mocked transport failures", async () => {
  assert.equal(normalizeHttpError(401, "{}", "k").code, "auth");
  const rl = normalizeHttpError(429, '{"error":{"message":"slow down key-123"}}', "key-123", "3");
  assert.equal(rl.code, "rate_limit");
  assert.equal(rl.retryAfterMs, 3000);
  assert.ok(!rl.message.includes("key-123"));
  assert.equal(normalizeHttpError(503, "x", "k").retryable, true);
  assert.equal(normalizeHttpError(400, "x", "k").retryable, false);
  assert.equal(normalizeHttpError(401, "x", "k").countsAgainstHealth, false);
  const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;
  const r = await callProvider("openai", "m", [{ role: "user", content: "hi" }], "k", { maxTokens: 5, fetchImpl: ok({ choices: [{ message: { content: "yo" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }) });
  assert.deepEqual([r.text, r.inputTokens, r.outputTokens], ["yo", 3, 1]);
  const a = await callProvider("anthropic", "m", [{ role: "system", content: "s" }, { role: "user", content: "hi" }], "k", { maxTokens: 5, fetchImpl: ok({ content: [{ text: "a" }, { text: "b" }], usage: { input_tokens: 2, output_tokens: 2 } }) });
  assert.equal(a.text, "ab");
  await assert.rejects(callProvider("openai", "m", [{ role: "user", content: "hi" }], "k", { maxTokens: 5, fetchImpl: ok({ unexpected: true }) }), (e) => e instanceof ProviderError && e.code === "malformed");
  await assert.rejects(callProvider("openai", "m", [], "k", { maxTokens: 5, fetchImpl: (async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }) as typeof fetch }), (e) => e instanceof ProviderError && e.code === "timeout");
  await assert.rejects(callProvider("openai", "m", [], "k", { maxTokens: 5, fetchImpl: (async () => new Response("<html>", { status: 200 })) as typeof fetch }), (e) => e instanceof ProviderError && e.code === "malformed");
});

test("telemetry: traceparent parsing", () => {
  assert.deepEqual(parseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"), { traceId: "4bf92f3577b34da6a3ce929d0e0e4736", parentSpanId: "00f067aa0ba902b7" });
  assert.equal(parseTraceparent("garbage"), null);
  assert.equal(parseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01"), null);
});
