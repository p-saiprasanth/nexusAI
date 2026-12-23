# NexusAI architecture, audit and roadmap

## 1. Audit of the uploaded repository (`update-ui-and-database-seeding.zip`)

| Area | Finding |
| --- | --- |
| **Genuinely worked** | Next.js 16 app, Drizzle schema for 8 tables, AES-256-GCM provider-key storage, real provider calls (OpenAI-compatible + Anthropic) with 30 s timeout, rank → call → fallback with attempts recorded, demo/live separation (`source` enum), idempotent seed, per-workspace isolation via hashed cookie, landing page + console in the black/white/gold language. |
| **Partially worked** | Routing used static `costTier/speedTier/qualityScore` numbers only — no history, no real pricing. “Cost” strategy was price-agnostic. Executions stored token counts but cost was always NULL (no pricing registry). |
| **UI/placeholder** | API keys were created and hashed but **never checked on any endpoint**. “Audit logs”/“About” were thin. Pricing, alerts, traces, evaluations, prompts: absent. |
| **Architecturally incorrect** | Single `[resource]` route holding all logic; business logic mixed into handlers; workspace = random cookie (no accounts, no RBAC, anyone with the cookie owns the data); no input schema validation; no request-size limits; errors partly swallowed. |
| **Security gaps** | No authentication/authorization; API-key auth missing; no CSRF protection beyond SameSite; no rate limiting; weak key derivation (plain sha256 of env secret); no redaction of stored prompts/responses; provider error text could echo secrets (partially handled). |
| **Missing** | Tests (none), env validation, docs, SDK, migrations beyond init, retention, health tracking, circuit breakers. |

## 2. Layers

- **Presentation** `src/components`, `src/app` (landing, login, docs, console). The console is a single client shell with grouped navigation; pages only call `/api/v1`.
- **API** `src/api/router.ts`: declarative table (method, pattern, role, scope, handler), Zod validation, structured errors, `x-request-id`, rate limits. `src/api/auth-routes.ts` for identity.
- **Business logic** `src/execution.ts`, `src/services/*` — no HTTP concerns; every function takes `project` (workspace id).
- **Pure engines** `src/engine/*` — deterministic, fully unit-tested.
- **Providers** `src/providers` — wire protocols, error normalisation, TTFT streaming, connection test.
- **Data** `src/db/schema.ts` (+ `drizzle/` migrations). **Background**: `nx_jobs` (Postgres `SKIP LOCKED`) drained after-response and by `scripts/worker.ts`.

## 3. Unified pipeline

```
request ─ auth/scope ─ validate ─ idempotency ─ classify ─ rank(policy + measured history + verified pricing + circuit state)
  ─ attempt(model₁) ⟲ retry w/ exponential backoff (transport errors only) ─ fallback(model₂…) ─ [optional quality retry]
  ─ cost(verified price | provider-reported | unknown) ─ ONE transaction: execution + decision + attempts + spans + logs
  ─ provider health / circuit breaker (separate best-effort write) ─ alerts evaluated after the response
evaluation runs call the same pipeline (origin=evaluation|judge) so every eval call is an execution with a trace.
```

Transport failure handling (retry/fallback/circuit) is deliberately separate from quality retry (needs a configured evaluator, capped at 2). Hard caps: 6 attempts and 90 s per execution.

## 4. Data model (all tenant tables carry `project` = workspace id)

Identity: `nx_users, nx_sessions, nx_password_resets, nx_workspaces, nx_memberships`.
Platform: `nx_providers, nx_keys (scopes), nx_models, nx_model_pricing, nx_routing_policies, nx_provider_health, nx_jobs`.
Telemetry: `nx_executions (trace_id, cost_kind, idempotency_key…), nx_execution_attempts, nx_routing_decisions, nx_spans, nx_logs, nx_activity, nx_alert_rules, nx_alerts`.
Prompts: `nx_prompts, nx_prompt_versions`.
Evaluation: `nx_eval_datasets, nx_eval_dataset_versions, nx_eval_cases (head + immutable snapshots), nx_eval_judges, nx_eval_runs, nx_eval_results, nx_eval_metrics`.

Constraints: FKs with cascades, unique `(project, idempotency_key)`, one open alert per dedupe key (partial unique index), unique `(run, case)` results, hot-path indexes on `(project, source, created_at)`. Migrations: `drizzle/0000_nexusai_init.sql` (original) → `0001_nexusai_platform.sql`.

Deviations from the brief: “organisations” are collapsed into workspaces; `nx_projects` is represented by `nx_executions.app_name`; `nx_eval_metrics` stores per-run metric aggregates (metric definitions live in code with methodology text).

## 5. Security model

Sessions: random 256-bit token, sha256 at rest, HttpOnly, 14 days. Passwords: scrypt. API keys: `nx_live_…`, sha256, scopes, revocation, rotation, 240 rpm. RBAC checked on every route; API keys cannot call console endpoints. CSRF: Origin/Sec-Fetch-Site check on cookie-authenticated writes. Tenant isolation: every service query filters on `project`; cross-tenant lookups return 404 (tested). Secrets: provider keys AES-256-GCM, never returned; log/prompt scrubbing for key-shaped strings always on; redaction mode per workspace.
Guest cookie workspaces are a legacy convenience (`NX_ALLOW_GUEST`), disabled by default in production.

## 6. Progress by phase

| Phase | Status |
| --- | --- |
| 0 Audit | Done (above). |
| 1 Foundation | Done: accounts, RBAC, API keys, validation, error model, tests. Not done: email verification. |
| 2 LLMOps | Done: executions, metrics, traces, logs, pricing, costs, alerts, prompts. Not done: webhooks. |
| 3 Evaluations | Done: datasets, runner, metrics, judge, comparison, reports. Limited: agent evals = single-step tool selection. |
| 4 Routing | Done: classifier, adaptive ranking, policies, fallback, circuit breaker, analytics. Live-provider behaviour unverified. |
| 5 Unified UX | Done: shell, overview, explorer, all pages wired to the API. No browser-automation tests. |
| 6 SDK/docs | Done: SDK (tested), `/docs`. Not published to npm. |
| 7 Production | Build/tests green; see README for deployment. Pending in your environment: live-provider smoke test, backups, shared rate limiter. |

## 7. Next steps

1. Run live smoke tests with real provider keys (`Test connection`, one execution per provider, one `stream: true`).
2. Add a mail transport (verification, recovery, invitations) and webhook delivery.
3. Playwright UI suite; OTLP exporter; Redis-backed rate limiting; embedding-based similarity metric.
4. Multi-step agent runs with executable tool registries.
