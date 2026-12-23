import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Every tenant-owned table carries `project` = the workspace id (text).
 *  - account workspaces:  `ws_<hex>`
 *  - guest workspaces:    sha256(nx_workspace cookie)  (only when NX_ALLOW_GUEST is on)
 * `source` separates illustrative sample rows ("demo") from real traffic ("live").
 * Live analytics must always filter on source = 'live'.
 */
export const nxSource = pgEnum("nx_source", ["demo", "live"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ───────────────────────── identity & access ───────────────────────── */

export const nxUsers = pgTable(
  "nx_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(), // scrypt$N$salt$hash
    emailVerifiedAt: ts("email_verified_at"),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: ts("locked_until"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_users_email_uq").on(t.email)],
);

export const nxSessions = pgTable(
  "nx_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => nxUsers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    activeWorkspace: text("active_workspace"),
    userAgent: text("user_agent"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_sessions_token_uq").on(t.tokenHash), index("nx_sessions_user_idx").on(t.userId)],
);

export const nxPasswordResets = pgTable(
  "nx_password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => nxUsers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_password_resets_token_uq").on(t.tokenHash)],
);

/** A workspace is the tenant boundary (organisation == workspace in this release). */
export const nxWorkspaces = pgTable("nx_workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerId: uuid("owner_id").references(() => nxUsers.id, { onDelete: "set null" }),
  monthlyBudgetUsd: numeric("monthly_budget_usd", { precision: 14, scale: 4 }),
  redactMode: text("redact_mode").notNull().default("pii"), // none | pii | full
  retentionDays: integer("retention_days").notNull().default(90),
  createdAt: createdAt(),
});

export const nxMemberships = pgTable(
  "nx_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: text("workspace_id").notNull().references(() => nxWorkspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => nxUsers.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // owner | admin | developer | viewer
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_memberships_ws_user_uq").on(t.workspaceId, t.userId), index("nx_memberships_user_idx").on(t.userId)],
);

/* ───────────────────────── providers, keys, models ───────────────────────── */

export const nxProviders = pgTable(
  "nx_providers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    provider: text("provider").notNull(),
    encryptedKey: text("encrypted_key").notNull(),
    keyHint: text("key_hint").notNull(),
    status: text("status").notNull().default("connected"),
    lastTestedAt: ts("last_tested_at"),
    lastTestOk: boolean("last_test_ok"),
    lastTestMessage: text("last_test_message"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("nx_providers_project_provider_uq").on(t.project, t.provider)],
);

/** Platform API keys – only a SHA-256 hash and a display prefix are stored. */
export const nxKeys = pgTable(
  "nx_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: jsonb("scopes").notNull().$type<string[]>().default(sql`'["executions:write","executions:read"]'::jsonb`),
    lastUsedAt: ts("last_used_at"),
    rotatedFrom: uuid("rotated_from"),
    createdAt: createdAt(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("nx_keys_project_idx").on(t.project), uniqueIndex("nx_keys_hash_uq").on(t.keyHash)],
);

export const nxModels = pgTable(
  "nx_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    displayName: text("display_name").notNull(),
    contextWindow: integer("context_window").notNull(),
    maxOutputTokens: integer("max_output_tokens").notNull(),
    qualityScore: integer("quality_score").notNull(),
    inputPricePerMtok: numeric("input_price_per_mtok", { precision: 12, scale: 6 }), // legacy; nx_model_pricing is authoritative
    outputPricePerMtok: numeric("output_price_per_mtok", { precision: 12, scale: 6 }),
    priceStatus: text("price_status").notNull().default("unverified"),
    capabilities: jsonb("capabilities").$type<Record<string, boolean>>(),
    status: text("status").notNull().default("active"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_models_project_model_source_uq").on(t.project, t.provider, t.model, t.source)],
);

/** Versioned price registry. Cost is only computed from rows whose verification = 'verified'. */
export const nxModelPricing = pgTable(
  "nx_model_pricing",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputPerMtok: numeric("input_per_mtok", { precision: 14, scale: 6 }).notNull(),
    outputPerMtok: numeric("output_per_mtok", { precision: 14, scale: 6 }).notNull(),
    cachedInputPerMtok: numeric("cached_input_per_mtok", { precision: 14, scale: 6 }),
    currency: text("currency").notNull().default("USD"),
    effectiveFrom: ts("effective_from").notNull(),
    sourceUrl: text("source_url"),
    verification: text("verification").notNull().default("unverified"), // verified | illustrative | unverified
    notes: text("notes"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("nx_model_pricing_uq").on(t.project, t.provider, t.model, t.effectiveFrom, t.source),
    index("nx_model_pricing_lookup_idx").on(t.project, t.provider, t.model),
  ],
);

/* ───────────────────────── executions & observability ───────────────────────── */

export const nxExecutions = pgTable(
  "nx_executions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    appName: text("app_name"), // logical application / project label supplied by the caller
    traceId: text("trace_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").notNull(),
    strategy: text("strategy").notNull().default("balanced"),
    taskType: text("task_type"),
    origin: text("origin").notNull().default("gateway"), // gateway | ingest | evaluation | console
    promptVersionId: uuid("prompt_version_id"),
    promptPreview: text("prompt_preview").notNull(),
    responsePreview: text("response_preview"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    latencyMs: integer("latency_ms"),
    ttftMs: integer("ttft_ms"),
    retryCount: integer("retry_count").notNull().default(0),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8 }),
    costKind: text("cost_kind").notNull().default("unknown"), // estimated | provider_reported | illustrative | unknown
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    idempotencyKey: text("idempotency_key"),
    actor: text("actor"), // user:<id> | key:<id>
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [
    index("nx_executions_project_source_created_idx").on(t.project, t.source, t.createdAt),
    index("nx_executions_trace_idx").on(t.traceId),
    index("nx_executions_model_idx").on(t.project, t.provider, t.model),
    uniqueIndex("nx_executions_idem_uq").on(t.project, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
  ],
);

export const nxRoutingDecisions = pgTable(
  "nx_routing_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    executionId: uuid("execution_id").notNull().references(() => nxExecutions.id, { onDelete: "cascade" }),
    strategy: text("strategy").notNull(),
    policyId: uuid("policy_id"),
    taskType: text("task_type"),
    adaptive: boolean("adaptive").notNull().default(false),
    selectedProvider: text("selected_provider").notNull(),
    selectedModel: text("selected_model").notNull(),
    reason: text("reason").notNull(),
    candidates: jsonb("candidates").notNull().$type<{ provider: string; model: string; score: number; breakdown?: Record<string, number | string | null>; excluded?: string }[]>(),
    estimatedCostUsd: numeric("estimated_cost_usd", { precision: 14, scale: 8 }),
    baselineCostUsd: numeric("baseline_cost_usd", { precision: 14, scale: 8 }),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_routing_project_source_created_idx").on(t.project, t.source, t.createdAt), index("nx_routing_exec_idx").on(t.executionId)],
);

export const nxExecutionAttempts = pgTable(
  "nx_execution_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    executionId: uuid("execution_id").notNull().references(() => nxExecutions.id, { onDelete: "cascade" }),
    attemptNo: integer("attempt_no").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    kind: text("kind").notNull().default("initial"), // initial | retry | fallback
    latencyMs: integer("latency_ms"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_attempts_execution_idx").on(t.executionId)],
);

/** OpenTelemetry-style spans (trace_id: 32 hex, span_id: 16 hex). */
export const nxSpans = pgTable(
  "nx_spans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    traceId: text("trace_id").notNull(),
    spanId: text("span_id").notNull(),
    parentSpanId: text("parent_span_id"),
    executionId: uuid("execution_id").references(() => nxExecutions.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("internal"), // server | internal | client
    status: text("status").notNull().default("ok"), // ok | error
    startedAt: ts("started_at").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    attributes: jsonb("attributes").$type<Record<string, unknown>>(),
    source: nxSource("source").notNull().default("live"),
  },
  (t) => [index("nx_spans_trace_idx").on(t.project, t.traceId), uniqueIndex("nx_spans_span_uq").on(t.project, t.traceId, t.spanId)],
);

export const nxLogs = pgTable(
  "nx_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    level: text("level").notNull(), // debug | info | warn | error
    event: text("event").notNull(), // request | response | provider_error | routing | retry | fallback | evaluation | system
    message: text("message").notNull(),
    executionId: uuid("execution_id").references(() => nxExecutions.id, { onDelete: "cascade" }),
    traceId: text("trace_id"),
    provider: text("provider"),
    model: text("model"),
    attributes: jsonb("attributes").$type<Record<string, unknown>>(),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_logs_project_created_idx").on(t.project, t.createdAt), index("nx_logs_trace_idx").on(t.traceId)],
);

export const nxActivity = pgTable(
  "nx_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    type: text("type").notNull(),
    actor: text("actor").notNull().default("system"),
    message: text("message").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_activity_project_created_idx").on(t.project, t.createdAt)],
);

export const nxProfiles = pgTable(
  "nx_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    role: text("role").notNull(),
    headline: text("headline").notNull(),
    bio: text("bio").notNull(),
    vision: text("vision").notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("nx_profiles_project_uq").on(t.project)],
);

/* ───────────────────────── alerts ───────────────────────── */

export const nxAlertRules = pgTable(
  "nx_alert_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull(), // error_rate | latency_p95 | cost_spike | token_anomaly | provider_down | budget
    threshold: doublePrecision("threshold").notNull(),
    windowMinutes: integer("window_minutes").notNull().default(60),
    minSamples: integer("min_samples").notNull().default(10),
    enabled: boolean("enabled").notNull().default(true),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_alert_rules_project_idx").on(t.project)],
);

export const nxAlerts = pgTable(
  "nx_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    ruleId: uuid("rule_id").references(() => nxAlertRules.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    severity: text("severity").notNull().default("warning"),
    message: text("message").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status").notNull().default("open"), // open | acknowledged | resolved
    acknowledgedBy: text("acknowledged_by"),
    acknowledgedAt: ts("acknowledged_at"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [
    index("nx_alerts_project_created_idx").on(t.project, t.createdAt),
    uniqueIndex("nx_alerts_open_dedupe_uq").on(t.project, t.dedupeKey).where(sql`${t.status} = 'open'`),
  ],
);

/* ───────────────────────── prompts ───────────────────────── */

export const nxPrompts = pgTable(
  "nx_prompts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_prompts_project_name_uq").on(t.project, t.name)],
);

export const nxPromptVersions = pgTable(
  "nx_prompt_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    promptId: uuid("prompt_id").notNull().references(() => nxPrompts.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    template: text("template").notNull(),
    variables: jsonb("variables").notNull().$type<string[]>(),
    provider: text("provider"),
    model: text("model"),
    note: text("note"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_prompt_versions_uq").on(t.promptId, t.version), index("nx_prompt_versions_project_idx").on(t.project)],
);

/* ───────────────────────── routing ───────────────────────── */

export interface PolicyWeights { quality: number; latency: number; cost: number; reliability: number }
export interface PolicyConstraints { maxLatencyMs?: number | null; maxInputPricePerMtok?: number | null; allowedProviders?: string[] | null; requireVerifiedPricing?: boolean }

export const nxRoutingPolicies = pgTable(
  "nx_routing_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    strategy: text("strategy").notNull().default("balanced"), // balanced | quality | speed | cost | custom
    weights: jsonb("weights").notNull().$type<PolicyWeights>(),
    constraints: jsonb("constraints").notNull().$type<PolicyConstraints>(),
    adaptive: boolean("adaptive").notNull().default(true),
    maxFallbacks: integer("max_fallbacks").notNull().default(2),
    maxRetries: integer("max_retries").notNull().default(1),
    qualityRetry: jsonb("quality_retry").notNull().$type<{ enabled: boolean; minScore: number; maxRetries: number }>(),
    isDefault: boolean("is_default").notNull().default(false),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_routing_policies_name_uq").on(t.project, t.name)],
);

export const nxProviderHealth = pgTable(
  "nx_provider_health",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    provider: text("provider").notNull(),
    state: text("state").notNull().default("closed"), // closed | open | half_open (circuit breaker)
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    openedAt: ts("opened_at"),
    lastFailureAt: ts("last_failure_at"),
    lastSuccessAt: ts("last_success_at"),
    lastError: text("last_error"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("nx_provider_health_uq").on(t.project, t.provider)],
);

/* ───────────────────────── evaluations ───────────────────────── */

export const nxEvalDatasets = pgTable(
  "nx_eval_datasets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    headHash: text("head_hash"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("nx_eval_datasets_name_uq").on(t.project, t.name)],
);

export const nxEvalDatasetVersions = pgTable(
  "nx_eval_dataset_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    datasetId: uuid("dataset_id").notNull().references(() => nxEvalDatasets.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    contentHash: text("content_hash").notNull(),
    caseCount: integer("case_count").notNull(),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_eval_dataset_versions_uq").on(t.datasetId, t.version)],
);

/** versionId NULL = editable head; non-null = immutable snapshot row. */
export const nxEvalCases = pgTable(
  "nx_eval_cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    datasetId: uuid("dataset_id").notNull().references(() => nxEvalDatasets.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").references(() => nxEvalDatasetVersions.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    input: text("input").notNull(),
    expectedOutput: text("expected_output"),
    referenceContext: text("reference_context"),
    criteria: text("criteria"),
    tags: jsonb("tags").notNull().$type<string[]>().default(sql`'[]'::jsonb`),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_eval_cases_dataset_idx").on(t.project, t.datasetId, t.versionId)],
);

export const nxEvalJudges = pgTable(
  "nx_eval_judges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    rubric: text("rubric").notNull(),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_eval_judges_name_uq").on(t.project, t.name)],
);

export const nxEvalRuns = pgTable(
  "nx_eval_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    datasetId: uuid("dataset_id").notNull().references(() => nxEvalDatasets.id, { onDelete: "cascade" }),
    datasetVersionId: uuid("dataset_version_id").notNull().references(() => nxEvalDatasetVersions.id, { onDelete: "cascade" }),
    targetProvider: text("target_provider").notNull(),
    targetModel: text("target_model").notNull(),
    promptVersionId: uuid("prompt_version_id"),
    systemPrompt: text("system_prompt"),
    judgeId: uuid("judge_id").references(() => nxEvalJudges.id, { onDelete: "set null" }),
    metrics: jsonb("metrics").notNull().$type<string[]>(),
    config: jsonb("config").notNull().$type<{ concurrency: number; maxRetries: number; temperature: number }>(),
    status: text("status").notNull().default("queued"), // queued | running | completed | partial | failed | cancelled
    total: integer("total").notNull().default(0),
    completed: integer("completed").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    summary: jsonb("summary").$type<Record<string, unknown>>(),
    error: text("error"),
    heartbeatAt: ts("heartbeat_at"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [index("nx_eval_runs_project_idx").on(t.project, t.createdAt)],
);

export interface MetricScore { score: number | null; method: string; reasoning?: string; failureCategories?: string[] }

export const nxEvalResults = pgTable(
  "nx_eval_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    runId: uuid("run_id").notNull().references(() => nxEvalRuns.id, { onDelete: "cascade" }),
    caseId: uuid("case_id").notNull().references(() => nxEvalCases.id, { onDelete: "cascade" }),
    executionId: uuid("execution_id"),
    status: text("status").notNull(), // passed | failed | error
    output: text("output"),
    scores: jsonb("scores").notNull().$type<Record<string, MetricScore>>(),
    overallScore: doublePrecision("overall_score"),
    latencyMs: integer("latency_ms"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8 }),
    costKind: text("cost_kind").notNull().default("unknown"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(1),
    source: nxSource("source").notNull().default("live"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nx_eval_results_run_case_uq").on(t.runId, t.caseId), index("nx_eval_results_project_idx").on(t.project, t.runId)],
);

/** Per-run, per-metric aggregates (written when a run finishes). */
export const nxEvalMetrics = pgTable(
  "nx_eval_metrics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    runId: uuid("run_id").notNull().references(() => nxEvalRuns.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    method: text("method").notNull(),
    avgScore: doublePrecision("avg_score"),
    minScore: doublePrecision("min_score"),
    maxScore: doublePrecision("max_score"),
    samples: integer("samples").notNull().default(0),
    source: nxSource("source").notNull().default("live"),
  },
  (t) => [uniqueIndex("nx_eval_metrics_run_metric_uq").on(t.runId, t.metric)],
);

/* ───────────────────────── background jobs ───────────────────────── */

export const nxJobs = pgTable(
  "nx_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    project: text("project").notNull(),
    kind: text("kind").notNull(), // eval_run
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    status: text("status").notNull().default("queued"), // queued | running | done | failed
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    lockedAt: ts("locked_at"),
    lastError: text("last_error"),
    runAt: ts("run_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("nx_jobs_poll_idx").on(t.status, t.runAt)],
);

export type Source = "demo" | "live";
