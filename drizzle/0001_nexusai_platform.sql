CREATE TABLE "nx_alert_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"threshold" double precision NOT NULL,
	"window_minutes" integer DEFAULT 60 NOT NULL,
	"min_samples" integer DEFAULT 10 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"rule_id" uuid,
	"kind" text NOT NULL,
	"severity" text DEFAULT 'warning' NOT NULL,
	"message" text NOT NULL,
	"details" jsonb,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"acknowledged_by" text,
	"acknowledged_at" timestamp with time zone,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"dataset_id" uuid NOT NULL,
	"version_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"input" text NOT NULL,
	"expected_output" text,
	"reference_context" text,
	"criteria" text,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata" jsonb,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_dataset_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"dataset_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"case_count" integer NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_datasets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"head_hash" text,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_judges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"rubric" text NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"run_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"method" text NOT NULL,
	"avg_score" double precision,
	"min_score" double precision,
	"max_score" double precision,
	"samples" integer DEFAULT 0 NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"run_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"execution_id" uuid,
	"status" text NOT NULL,
	"output" text,
	"scores" jsonb NOT NULL,
	"overall_score" double precision,
	"latency_ms" integer,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" numeric(14, 8),
	"cost_kind" text DEFAULT 'unknown' NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_eval_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"dataset_id" uuid NOT NULL,
	"dataset_version_id" uuid NOT NULL,
	"target_provider" text NOT NULL,
	"target_model" text NOT NULL,
	"prompt_version_id" uuid,
	"system_prompt" text,
	"judge_id" uuid,
	"metrics" jsonb NOT NULL,
	"config" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"completed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"summary" jsonb,
	"error" text,
	"heartbeat_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"locked_at" timestamp with time zone,
	"last_error" text,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"level" text NOT NULL,
	"event" text NOT NULL,
	"message" text NOT NULL,
	"execution_id" uuid,
	"trace_id" text,
	"provider" text,
	"model" text,
	"attributes" jsonb,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_model_pricing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_per_mtok" numeric(14, 6) NOT NULL,
	"output_per_mtok" numeric(14, 6) NOT NULL,
	"cached_input_per_mtok" numeric(14, 6),
	"currency" text DEFAULT 'USD' NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"source_url" text,
	"verification" text DEFAULT 'unverified' NOT NULL,
	"notes" text,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_password_resets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_prompt_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"prompt_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"template" text NOT NULL,
	"variables" jsonb NOT NULL,
	"provider" text,
	"model" text,
	"note" text,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_provider_health" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"provider" text NOT NULL,
	"state" text DEFAULT 'closed' NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"opened_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_routing_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"strategy" text DEFAULT 'balanced' NOT NULL,
	"weights" jsonb NOT NULL,
	"constraints" jsonb NOT NULL,
	"adaptive" boolean DEFAULT true NOT NULL,
	"max_fallbacks" integer DEFAULT 2 NOT NULL,
	"max_retries" integer DEFAULT 1 NOT NULL,
	"quality_retry" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"active_workspace" text,
	"user_agent" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_spans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"trace_id" text NOT NULL,
	"span_id" text NOT NULL,
	"parent_span_id" text,
	"execution_id" uuid,
	"name" text NOT NULL,
	"kind" text DEFAULT 'internal' NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"attributes" jsonb,
	"source" "nx_source" DEFAULT 'live' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"email_verified_at" timestamp with time zone,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid,
	"monthly_budget_usd" numeric(14, 4),
	"redact_mode" text DEFAULT 'pii' NOT NULL,
	"retention_days" integer DEFAULT 90 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nx_execution_attempts" ADD COLUMN "error_code" text;--> statement-breakpoint
ALTER TABLE "nx_execution_attempts" ADD COLUMN "kind" text DEFAULT 'initial' NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "app_name" text;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "trace_id" text;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "task_type" text;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "origin" text DEFAULT 'gateway' NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "prompt_version_id" uuid;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "cached_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "ttft_ms" integer;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "fallback_used" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "cost_kind" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "error_code" text;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "actor" text;--> statement-breakpoint
ALTER TABLE "nx_executions" ADD COLUMN "metadata" jsonb;--> statement-breakpoint
ALTER TABLE "nx_keys" ADD COLUMN "scopes" jsonb DEFAULT '["executions:write","executions:read"]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_keys" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "nx_keys" ADD COLUMN "rotated_from" uuid;--> statement-breakpoint
ALTER TABLE "nx_models" ADD COLUMN "capabilities" jsonb;--> statement-breakpoint
ALTER TABLE "nx_providers" ADD COLUMN "last_tested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "nx_providers" ADD COLUMN "last_test_ok" boolean;--> statement-breakpoint
ALTER TABLE "nx_providers" ADD COLUMN "last_test_message" text;--> statement-breakpoint
ALTER TABLE "nx_routing_decisions" ADD COLUMN "policy_id" uuid;--> statement-breakpoint
ALTER TABLE "nx_routing_decisions" ADD COLUMN "task_type" text;--> statement-breakpoint
ALTER TABLE "nx_routing_decisions" ADD COLUMN "adaptive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "nx_routing_decisions" ADD COLUMN "estimated_cost_usd" numeric(14, 8);--> statement-breakpoint
ALTER TABLE "nx_routing_decisions" ADD COLUMN "baseline_cost_usd" numeric(14, 8);--> statement-breakpoint
ALTER TABLE "nx_alerts" ADD CONSTRAINT "nx_alerts_rule_id_nx_alert_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."nx_alert_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_cases" ADD CONSTRAINT "nx_eval_cases_dataset_id_nx_eval_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."nx_eval_datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_cases" ADD CONSTRAINT "nx_eval_cases_version_id_nx_eval_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."nx_eval_dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_dataset_versions" ADD CONSTRAINT "nx_eval_dataset_versions_dataset_id_nx_eval_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."nx_eval_datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_metrics" ADD CONSTRAINT "nx_eval_metrics_run_id_nx_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."nx_eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_results" ADD CONSTRAINT "nx_eval_results_run_id_nx_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."nx_eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_results" ADD CONSTRAINT "nx_eval_results_case_id_nx_eval_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."nx_eval_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_runs" ADD CONSTRAINT "nx_eval_runs_dataset_id_nx_eval_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."nx_eval_datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_runs" ADD CONSTRAINT "nx_eval_runs_dataset_version_id_nx_eval_dataset_versions_id_fk" FOREIGN KEY ("dataset_version_id") REFERENCES "public"."nx_eval_dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_eval_runs" ADD CONSTRAINT "nx_eval_runs_judge_id_nx_eval_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."nx_eval_judges"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_logs" ADD CONSTRAINT "nx_logs_execution_id_nx_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."nx_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_memberships" ADD CONSTRAINT "nx_memberships_workspace_id_nx_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."nx_workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_memberships" ADD CONSTRAINT "nx_memberships_user_id_nx_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."nx_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_password_resets" ADD CONSTRAINT "nx_password_resets_user_id_nx_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."nx_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_prompt_versions" ADD CONSTRAINT "nx_prompt_versions_prompt_id_nx_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."nx_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_sessions" ADD CONSTRAINT "nx_sessions_user_id_nx_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."nx_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_spans" ADD CONSTRAINT "nx_spans_execution_id_nx_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."nx_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_workspaces" ADD CONSTRAINT "nx_workspaces_owner_id_nx_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."nx_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nx_alert_rules_project_idx" ON "nx_alert_rules" USING btree ("project");--> statement-breakpoint
CREATE INDEX "nx_alerts_project_created_idx" ON "nx_alerts" USING btree ("project","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_alerts_open_dedupe_uq" ON "nx_alerts" USING btree ("project","dedupe_key") WHERE "nx_alerts"."status" = 'open';--> statement-breakpoint
CREATE INDEX "nx_eval_cases_dataset_idx" ON "nx_eval_cases" USING btree ("project","dataset_id","version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_eval_dataset_versions_uq" ON "nx_eval_dataset_versions" USING btree ("dataset_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_eval_datasets_name_uq" ON "nx_eval_datasets" USING btree ("project","name");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_eval_judges_name_uq" ON "nx_eval_judges" USING btree ("project","name");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_eval_metrics_run_metric_uq" ON "nx_eval_metrics" USING btree ("run_id","metric");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_eval_results_run_case_uq" ON "nx_eval_results" USING btree ("run_id","case_id");--> statement-breakpoint
CREATE INDEX "nx_eval_results_project_idx" ON "nx_eval_results" USING btree ("project","run_id");--> statement-breakpoint
CREATE INDEX "nx_eval_runs_project_idx" ON "nx_eval_runs" USING btree ("project","created_at");--> statement-breakpoint
CREATE INDEX "nx_jobs_poll_idx" ON "nx_jobs" USING btree ("status","run_at");--> statement-breakpoint
CREATE INDEX "nx_logs_project_created_idx" ON "nx_logs" USING btree ("project","created_at");--> statement-breakpoint
CREATE INDEX "nx_logs_trace_idx" ON "nx_logs" USING btree ("trace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_memberships_ws_user_uq" ON "nx_memberships" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX "nx_memberships_user_idx" ON "nx_memberships" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_model_pricing_uq" ON "nx_model_pricing" USING btree ("project","provider","model","effective_from","source");--> statement-breakpoint
CREATE INDEX "nx_model_pricing_lookup_idx" ON "nx_model_pricing" USING btree ("project","provider","model");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_password_resets_token_uq" ON "nx_password_resets" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_prompt_versions_uq" ON "nx_prompt_versions" USING btree ("prompt_id","version");--> statement-breakpoint
CREATE INDEX "nx_prompt_versions_project_idx" ON "nx_prompt_versions" USING btree ("project");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_prompts_project_name_uq" ON "nx_prompts" USING btree ("project","name");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_provider_health_uq" ON "nx_provider_health" USING btree ("project","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_routing_policies_name_uq" ON "nx_routing_policies" USING btree ("project","name");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_sessions_token_uq" ON "nx_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "nx_sessions_user_idx" ON "nx_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "nx_spans_trace_idx" ON "nx_spans" USING btree ("project","trace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_spans_span_uq" ON "nx_spans" USING btree ("project","trace_id","span_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_users_email_uq" ON "nx_users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "nx_executions_trace_idx" ON "nx_executions" USING btree ("trace_id");--> statement-breakpoint
CREATE INDEX "nx_executions_model_idx" ON "nx_executions" USING btree ("project","provider","model");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_executions_idem_uq" ON "nx_executions" USING btree ("project","idempotency_key") WHERE "nx_executions"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "nx_keys_hash_uq" ON "nx_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "nx_routing_exec_idx" ON "nx_routing_decisions" USING btree ("execution_id");