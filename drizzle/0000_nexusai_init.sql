CREATE TYPE "public"."nx_source" AS ENUM('demo', 'live');--> statement-breakpoint
CREATE TABLE "nx_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"type" text NOT NULL,
	"actor" text DEFAULT 'system' NOT NULL,
	"message" text NOT NULL,
	"metadata" jsonb,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_execution_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"execution_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"error_message" text,
	"latency_ms" integer,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"strategy" text DEFAULT 'balanced' NOT NULL,
	"prompt_preview" text NOT NULL,
	"response_preview" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"latency_ms" integer,
	"cost_usd" numeric(14, 8),
	"error_message" text,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "nx_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"display_name" text NOT NULL,
	"context_window" integer NOT NULL,
	"max_output_tokens" integer NOT NULL,
	"quality_score" integer NOT NULL,
	"input_price_per_mtok" numeric(12, 6),
	"output_price_per_mtok" numeric(12, 6),
	"price_status" text DEFAULT 'unverified' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"headline" text NOT NULL,
	"bio" text NOT NULL,
	"vision" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"provider" text NOT NULL,
	"encrypted_key" text NOT NULL,
	"key_hint" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nx_routing_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"execution_id" uuid NOT NULL,
	"strategy" text NOT NULL,
	"selected_provider" text NOT NULL,
	"selected_model" text NOT NULL,
	"reason" text NOT NULL,
	"candidates" jsonb NOT NULL,
	"source" "nx_source" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nx_execution_attempts" ADD CONSTRAINT "nx_execution_attempts_execution_id_nx_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."nx_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nx_routing_decisions" ADD CONSTRAINT "nx_routing_decisions_execution_id_nx_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."nx_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nx_activity_project_created_idx" ON "nx_activity" USING btree ("project","created_at");--> statement-breakpoint
CREATE INDEX "nx_attempts_execution_idx" ON "nx_execution_attempts" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "nx_executions_project_source_created_idx" ON "nx_executions" USING btree ("project","source","created_at");--> statement-breakpoint
CREATE INDEX "nx_keys_project_idx" ON "nx_keys" USING btree ("project");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_models_project_model_source_uq" ON "nx_models" USING btree ("project","provider","model","source");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_profiles_project_uq" ON "nx_profiles" USING btree ("project");--> statement-breakpoint
CREATE UNIQUE INDEX "nx_providers_project_provider_uq" ON "nx_providers" USING btree ("project","provider");--> statement-breakpoint
CREATE INDEX "nx_routing_project_source_created_idx" ON "nx_routing_decisions" USING btree ("project","source","created_at");