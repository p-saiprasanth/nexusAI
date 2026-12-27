# NexusAI — Unified AI Infrastructure

**Observe → Evaluate → Optimize.** One workspace-scoped control plane for LLM observability, agent/model evaluations and adaptive model routing.

Stack: Next.js 16 (App Router) · React 19 · TypeScript (strict) · PostgreSQL + Drizzle ORM · Zod · Tailwind CSS 4. Visual identity: black / white / gold editorial (unchanged).

## What it does

| Pillar | Implemented |
| --- | --- |
| **LLMOps** | Unified execution tracking (IDs, tokens, latency, TTFT, retries, fallback, cost), SQL-computed metrics (P50/95/99), OTel-style traces/spans, structured secret-scrubbed logs, configurable prompt/response redaction, pricing registry + cost analytics + budgets, alert rules with dedupe/ack/auto-resolve, prompt versions with diff, stats and live testing. |
| **Evaluations** | Versioned datasets (CSV/JSONL/JSON import with line-accurate errors), async resumable runs backed by a Postgres job queue, 5 deterministic metrics + 5 LLM-judge metrics (strict-schema parsing, repair retry, rubric/limitations exposed), per-case results linked to executions/traces, paired experiment comparison with regression analysis, reports with CSV/JSON export. |
| **Routing** | Deterministic query classifier, transparent weighted ranking (quality/latency/cost/reliability) using measured history when `adaptive`, policies (strategies + custom weights + constraints), retries with exponential backoff, fallback, per-provider circuit breaker, optional evaluation-backed quality retry, savings vs. an explicit baseline, dry-run “Model selection”. |
| **Platform** | Accounts (scrypt, lockout, recovery), sessions, workspaces, RBAC (owner/admin/developer/viewer), scoped hashed API keys with rotation, rate limits, CSRF origin checks, tenant isolation on every query, AES-256-GCM provider credentials with key rotation, TypeScript SDK, `/docs`. |

Live and demo data are **separate**: every row has `source = 'live' | 'demo'`; the console has a Live/Demo switch and a visible demo banner. Demo prices are labelled *illustrative*; cost is never guessed for live traffic.

## Quick start

```bash
npm ci                        # install versions recorded in package-lock.json
cp .env.example .env          # set DATABASE_URL and NX_ENCRYPTION_KEY (openssl rand -hex 32)
npx drizzle-kit migrate --config=drizzle.local.config.ts
npm run dev                   # http://localhost:3000
```

Use a **fresh local PostgreSQL database** for development and tests, not a production database. The explicit `drizzle.local.config.ts` reads your configured `DATABASE_URL` and refuses to migrate if it is not set. The existing platform configuration remains available for compatibility.

Sign up at `/login` — a new workspace is created and sample data is loaded once (Demo mode). Connect a real provider key under **Models → Provider connections**, then run an execution. In development `NX_ALLOW_GUEST` defaults to on (browser-cookie workspaces); it is **off in production** unless you set it.

### Commands (package.json is managed by the platform; use `npx`)

| Task | Command |
| --- | --- |
| Type check / lint / build | `npx tsc --noEmit` · `npx eslint .` · `npm run build` |
| Unit tests (no DB) | `node --import tsx --test tests/unit.test.ts` |
| Integration tests (dedicated test DB, mocked provider HTTP) | `node --import tsx --test tests/integration.test.ts` |
| HTTP e2e (running server) | `BASE_URL=http://localhost:3000 node tests/e2e.mjs` |
| SDK e2e (running server) | `BASE_URL=http://localhost:3000 node --import tsx tests/sdk.e2e.ts` |
| Seed / clear demo data | `npx tsx scripts/seed.ts --project=<workspace id> [--clear]` |
| Dedicated eval worker | `npx tsx scripts/worker.ts` |

## Environment

See `.env.example`. Required: `DATABASE_URL`, `NX_ENCRYPTION_KEY` (production refuses to store provider keys without a 24+ char key). Optional: `NX_ENCRYPTION_KEY_PREVIOUS` (rotation), `NX_ALLOW_GUEST`, `NX_API_RATE_LIMIT`, `NX_LOG_RESET_LINKS`.

## Deployment

1. Provision PostgreSQL 14+; set the env vars above (secrets via your platform's secret store, never committed).
2. Run `npx drizzle-kit migrate --config=drizzle.local.config.ts` (SQL in `drizzle/`) only against the intended database, then `npm run build && npm start`.
3. Health check: `GET /api/health` (executes `select 1`).
4. Run behind HTTPS; cookies become `Secure; SameSite=None; Partitioned` automatically when `x-forwarded-proto: https`.
5. Backups: schedule `pg_dump` of the database (credentials are encrypted, but protect dumps and `NX_ENCRYPTION_KEY` separately). Retention: **Settings → Workspace → Purge expired** (or call `POST /api/v1/workspace/purge` from a cron).
6. Rotate the encryption key: set the new value in `NX_ENCRYPTION_KEY`, keep the old in `NX_ENCRYPTION_KEY_PREVIOUS`, re-save provider keys (or call `reencrypt`), then remove the old key.
7. Rate limits are in-memory per instance; for multiple replicas put a shared limiter (e.g. at the gateway) in front.

## Architecture

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (layers, data model, pipeline, audit findings, roadmap) and `/docs` in the running app (API + SDK).

```
src/engine/      pure logic: cost, classify, scoring (router + circuit breaker), redact, metrics, judge, dataset-parse
src/providers/   provider adapter, error normalisation, streaming/TTFT, connection test
src/execution.ts unified pipeline (gateway + ingest)
src/services/    routing, observability, evals (+ job queue), workspace (settings, members, pricing, prompts), telemetry
src/api/         versioned router (/api/v1), auth routes; app/api/v1/[...path] is a thin adapter
src/lib/         auth/RBAC/sessions, http helpers (validation, rate limit), client hooks
src/sdk/         zero-dependency TypeScript SDK
tests/           unit · integration · HTTP e2e · SDK e2e
```

## Verification status (be explicit)

### Independent local verification (27 December 2026)

Fresh checkout tested with Node.js 24.24.0, npm 11.21.3, PostgreSQL 17.12, a dedicated synthetic localhost database and no live model-provider credentials.

| Check | Result |
| --- | --- |
| Dependency install / lockfile consistency | 395 packages installed; `npm ci --dry-run --offline` succeeded using the populated test cache |
| SQL migrations / explicit CLI config | Both migrations applied to a fresh database; 30 public tables; missing DATABASE_URL rejected |
| TypeScript / ESLint | Type-check passed; 0 lint errors, 12 warnings |
| Unit tests | 14/14 passed |
| Real PostgreSQL integration tests | 16/16 passed; provider HTTP mocked |
| Production build | Passed; generated the app routes |
| HTTP end-to-end | 18/18 passed on the loopback production server |
| SDK end-to-end | Passed after making asynchronous delivery assertions poll for the expected result rather than relying on a fixed 800 ms delay; three telemetry events persisted |

These tests verify the local application paths and test fixtures, not a public deployment, real provider responses or production workload performance. Keep development/test data separate from any real data.

Verified by automated tests in this repo: cost formula, classification, ranking/adaptive/circuit breaker, redaction, metrics, judge parsing, dataset parsing, crypto + rotation, provider error normalisation, persistence, retry → fallback, idempotency, pricing, evaluation runs (including partial failures and malformed judge replies), alerts, prompts, cross-tenant isolation, auth/CSRF/RBAC/API-key scopes over real HTTP, SDK against a real server.

**Not verified / not implemented** (do not assume these work):
- Successful completions from **real provider APIs** (no credentials were available). Adapters follow the documented OpenAI/Anthropic wire formats and are tested against mocked HTTP only; **streaming/TTFT against live providers is untested**. Use *Models → Provider connections → Test connection*, then a live execution.
- Email verification and email delivery (password-recovery links are only logged when `NX_LOG_RESET_LINKS=true`/non-production). Invitations by email. Webhook subscriptions.
- Multi-step agent tool *execution* (only single-step tool-selection scoring is supported). Embedding-based semantic similarity (the metric is lexical and labelled so).
- Browser-driven UI tests (no headless browser in this environment); UI was verified through type-check, production build and the HTTP tests of every endpoint it calls.
- Distributed rate limiting, OTLP wire export (traces are OTel-compatible in shape, exported as JSON).
- Organisations above workspaces: a workspace is the tenant boundary.
- `npm audit` reports advisories in transitive dev tooling (e.g. `cross-spawn`); run `npm audit fix` in your environment.
