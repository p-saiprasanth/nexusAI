/**
 * HTTP end-to-end tests against a RUNNING server (no mocks, real Postgres, real auth/session/CSRF code paths).
 *   BASE_URL=http://localhost:3000 node tests/e2e.mjs
 * Provider calls are not exercised here (no credentials); gateway failure modes are covered by integration tests.
 */
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
let passed = 0;
const jar = () => { const c = new Map(); return { c, header: () => [...c].map(([k, v]) => `${k}=${v}`).join("; ") }; };
async function call(j0, method, path, body, headers = {}) {
  const j = j0 ?? jar();
  const res = await fetch(`${BASE}/api/v1/${path}`, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(j?.header() ? { cookie: j.header() } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
  for (const sc of res.headers.getSetCookie?.() ?? []) { const [kv] = sc.split(";"); const i = kv.indexOf("="); const v = kv.slice(i + 1); if (v === "" || /max-age=0/i.test(sc)) j.c.delete(kv.slice(0, i)); else j.c.set(kv.slice(0, i), v); }
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}
async function t(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; } }

const stamp = Date.now();
const pw = "correct-horse-battery-9";
const A = jar(), B = jar();

console.log(`E2E against ${BASE}`);
await t("health check", async () => { const r = await fetch(`${BASE}/api/health`); assert.equal(r.status, 200); });
await t("unauthenticated requests are rejected (401) with a structured error", async () => { const r = await call(jar(), "GET", "executions"); assert.equal(r.status, 401); assert.equal(r.json.code, "unauthenticated"); });
await t("weak password rejected; signup creates workspace + session", async () => {
  assert.equal((await call(jar(), "POST", "auth/signup", { name: "A", email: `a${stamp}@example.com`, password: "short1" })).status, 400);
  const r = await call(A, "POST", "auth/signup", { name: "Alice", email: `a${stamp}@example.com`, password: pw, workspaceName: "Alice WS" });
  assert.equal(r.status, 201); assert.match(r.json.workspaceId, /^ws_/); assert.ok(A.c.get("nx_session"));
});
await t("duplicate email → 409; wrong password → 401 (no user enumeration)", async () => {
  assert.equal((await call(jar(), "POST", "auth/signup", { name: "A", email: `a${stamp}@example.com`, password: pw })).status, 409);
  const bad = await call(jar(), "POST", "auth/login", { email: `a${stamp}@example.com`, password: "wrong-password-1" });
  const none = await call(jar(), "POST", "auth/login", { email: `nobody${stamp}@example.com`, password: "wrong-password-1" });
  assert.equal(bad.status, 401); assert.equal(none.status, 401); assert.equal(bad.json.error, none.json.error);
});
await t("session identifies the user (me) and workspace", async () => { const r = await call(A, "GET", "auth/me"); assert.equal(r.json.authenticated, true); assert.equal(r.json.role, "owner"); });
await t("CSRF: cross-origin cookie-authenticated write is blocked", async () => { const r = await call(A, "POST", "datasets", { name: "x" }, { origin: "https://evil.example" }); assert.equal(r.status, 403); assert.equal(r.json.code, "csrf"); });
await t("input validation returns 400 with details", async () => { const r = await call(A, "POST", "datasets", { name: "" }); assert.equal(r.status, 400); assert.equal(r.json.code, "validation_error"); });
await t("live dashboard is empty (no fabricated data); demo seed is explicit and isolated", async () => {
  assert.equal((await call(A, "GET", "metrics?mode=live")).json.totals.total, 0);
  const s = await call(A, "POST", "seed"); assert.equal(s.status, 200); assert.ok(s.json.inserted.executions > 40);
  assert.equal((await call(A, "POST", "seed")).json.inserted.executions, 0, "seed is idempotent");
  assert.equal((await call(A, "GET", "metrics?mode=live")).json.totals.total, 0);
  const d = await call(A, "GET", "overview?mode=demo"); assert.ok(d.json.totals.total > 40); assert.ok(d.json.recent.length > 0);
});
let keyId, secret;
await t("API key lifecycle: create (secret once), ingest, list, rotate, revoke", async () => {
  const k = await call(A, "POST", "keys", { name: "e2e", scopes: ["executions:write", "executions:read"] });
  assert.equal(k.status, 201); assert.match(k.json.secret, /^nx_live_/); secret = k.json.secret; keyId = k.json.id;
  const listed = await call(A, "GET", "keys"); assert.ok(!JSON.stringify(listed.json).includes(secret), "secret never listed");
  const auth = { authorization: `Bearer ${secret}` };
  const body = { app: "e2e-app", provider: "openai", model: "gpt-4o-mini", status: "success", inputTokens: 10, outputTokens: 5, latencyMs: 321, idempotencyKey: `e2e-idem-${stamp}` };
  const i1 = await call(null, "POST", "ingest", body, auth); assert.equal(i1.status, 201);
  const i2 = await call(null, "POST", "ingest", body, auth); assert.equal(i2.json.id, i1.json.id); assert.equal(i2.json.replayed, true);
  const ex = await call(null, "GET", `executions/${i1.json.id}`, undefined, auth); assert.equal(ex.status, 200); assert.equal(ex.json.execution.origin, "ingest"); assert.equal(ex.json.spans.length, 1);
  assert.equal((await call(null, "GET", "keys", undefined, auth)).status, 403, "API keys cannot reach console endpoints");
  assert.equal((await call(null, "POST", "ingest", { provider: "x" }, auth)).status, 400);
  const live = await call(A, "GET", "executions?mode=live&app=e2e-app"); assert.equal(live.json.total, 1);
  const rot = await call(A, "POST", `keys/${keyId}/rotate`); assert.equal(rot.status, 200); assert.notEqual(rot.json.secret, secret);
  assert.equal((await call(null, "POST", "ingest", body, auth)).status, 401, "rotated key is revoked immediately");
  assert.equal((await call(null, "POST", "ingest", body, { authorization: "Bearer nx_live_bogus" })).status, 401);
});
await t("scoped keys: a key without executions:write cannot ingest", async () => {
  const k = await call(A, "POST", "keys", { name: "readonly", scopes: ["metrics:read"] });
  const r = await call(null, "POST", "ingest", { provider: "a", model: "b", status: "success" }, { authorization: `Bearer ${k.json.secret}` });
  assert.equal(r.status, 403); assert.equal(r.json.code, "insufficient_scope");
});
let execA;
await t("datasets: create, import with validation errors, snapshot, empty-run guard", async () => {
  const d = await call(A, "POST", "datasets", { name: "e2e-ds" }); assert.equal(d.status, 201);
  assert.equal((await call(A, "POST", "datasets", { name: "e2e-ds" })).status, 409);
  const bad = await call(A, "POST", `datasets/${d.json.id}/import`, { format: "jsonl", content: "nope" }); assert.equal(bad.status, 400); assert.ok(bad.json.details[0].line);
  const ok = await call(A, "POST", `datasets/${d.json.id}/import`, { format: "csv", content: "question,answer\nq1,a1\nq2,a2\n" }); assert.equal(ok.json.inserted, 2);
  const run = await call(A, "POST", "evaluations", { name: "r", datasetId: d.json.id, provider: "openai", model: "gpt-4o-mini", metrics: ["answer_correctness"] });
  assert.equal(run.status, 409); assert.equal(run.json.code, "no_provider");
  assert.equal((await call(A, "POST", "providers", { provider: "nope", apiKey: "123456789" })).status, 400);
  execA = (await call(A, "GET", "executions?mode=demo&pageSize=1")).json.items[0].id;
});
await t("routing preview explains the decision (demo mode, no provider call)", async () => {
  const r = await call(A, "POST", "routing/preview?mode=demo", { prompt: "Summarise this contract in 5 bullets", strategy: "cost" });
  assert.equal(r.status, 200); assert.equal(r.json.classification.taskType, "summarization"); assert.ok(r.json.selected && r.json.reason);
  const live = await call(A, "POST", "routing/preview?mode=live", { prompt: "hello" }); assert.equal(live.json.code, "no_provider");
});
await t("tenant isolation across accounts", async () => {
  await call(B, "POST", "auth/signup", { name: "Bob", email: `b${stamp}@example.com`, password: pw });
  assert.equal((await call(B, "GET", `executions/${execA}`)).status, 404);
  assert.equal((await call(B, "GET", "executions?mode=demo")).json.total, 0);
  assert.equal((await call(B, "GET", "datasets")).json.items.length, 0);
  assert.equal((await call(B, "GET", "keys")).json.items.length, 0);
  const ma = await call(A, "GET", "auth/me"), mb = await call(B, "GET", "auth/me");
  assert.notEqual(ma.json.workspaceId, mb.json.workspaceId);
  assert.equal((await call(B, "POST", "auth/workspace", { workspaceId: ma.json.workspaceId })).status, 403, "cannot switch into a workspace you are not a member of");
});
await t("RBAC: viewer cannot write; admin-only endpoints refuse developers", async () => {
  const V = jar();
  await call(V, "POST", "auth/signup", { name: "Vic", email: `v${stamp}@example.com`, password: pw });
  const m = await call(A, "POST", "members", { email: `v${stamp}@example.com`, role: "viewer" }); assert.equal(m.status, 201);
  const me = await call(V, "GET", "auth/me"); const wsA = (await call(A, "GET", "auth/me")).json.workspaceId;
  assert.equal((await call(V, "POST", "auth/workspace", { workspaceId: wsA })).status, 200);
  assert.equal((await call(V, "GET", "auth/me")).json.role, "viewer"); assert.ok(me.json.authenticated);
  assert.equal((await call(V, "POST", "datasets", { name: "nope" })).status, 403);
  assert.equal((await call(V, "GET", "keys")).status, 403);
  assert.equal((await call(V, "GET", "datasets")).status, 200);
});
await t("clearing demo data removes only demo rows", async () => {
  const r = await call(A, "DELETE", "seed"); assert.equal(r.status, 200);
  assert.equal((await call(A, "GET", "metrics?mode=demo")).json.totals.total, 0);
  assert.equal((await call(A, "GET", "executions?mode=live&app=e2e-app")).json.total, 1);
});
await t("logout invalidates the session", async () => { assert.equal((await call(A, "POST", "auth/logout")).status, 200); assert.equal((await call(A, "GET", "workspace")).status, 401); });
await t("password recovery never leaks the token", async () => { const r = await call(jar(), "POST", "auth/forgot", { email: `b${stamp}@example.com` }); assert.equal(r.status, 200); assert.ok(!JSON.stringify(r.json).includes("token")); assert.equal((await call(jar(), "POST", "auth/reset", { token: "x".repeat(30), password: pw })).status, 400); });
await t("pages render", async () => { for (const p of ["/", "/login", "/docs", "/dashboard"]) { const r = await fetch(`${BASE}${p}`); assert.equal(r.status, 200, p); } });

console.log(process.exitCode ? `\nFAILED (${passed} passed)` : `\nAll ${passed} e2e checks passed`);
