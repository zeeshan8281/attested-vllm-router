CREATE TABLE "api_key" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hashed_key" text NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "api_key_prefix_unique" UNIQUE("prefix")
);
--> statement-breakpoint
CREATE TABLE "benchmark_result_model_cost" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"result_id" uuid NOT NULL,
	"provider_model_id" uuid NOT NULL,
	"cost_usd" numeric(12, 6),
	"input_tokens" bigint,
	"output_tokens" bigint,
	"cache_read_tokens" bigint
);
--> statement-breakpoint
CREATE TABLE "benchmark_result" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"score" numeric,
	"duration_ms" bigint,
	"cost_usd" numeric(12, 6),
	"error" text,
	"artifact" text
);
--> statement-breakpoint
CREATE TABLE "benchmark_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "benchmark_submission_model" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"provider_model_id" uuid NOT NULL,
	"role" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark_submission_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"task_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark_submission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"primary_provider_model_id" uuid NOT NULL,
	"harness_config_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark_task_category" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark_task_result" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"result_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"score" numeric,
	"duration_ms" bigint,
	"cost_usd" numeric(12, 6),
	"error" text,
	"artifact" text
);
--> statement-breakpoint
CREATE TABLE "benchmark_task_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"artifact" text
);
--> statement-breakpoint
CREATE TABLE "benchmark_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"category_id" uuid,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark_variant_task" (
	"variant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	CONSTRAINT "benchmark_variant_task_variant_id_task_id_pk" PRIMARY KEY("variant_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "benchmark_variant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_ranked" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"display_url" text,
	"research_url" text,
	"github_url" text,
	CONSTRAINT "benchmark_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "harness_config" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"versioned_harness_id" uuid NOT NULL,
	"instruction" text NOT NULL,
	"skills" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"agents" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "harness" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"display_url" text,
	CONSTRAINT "harness_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "model_creator" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"display_url" text
);
--> statement-breakpoint
CREATE TABLE "model" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"creator_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_model_api_cost" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_model_id" uuid NOT NULL,
	"input_m" bigint NOT NULL,
	"output_m" bigint NOT NULL,
	"cache_read_m" bigint NOT NULL,
	"cache_write_m" bigint NOT NULL,
	"currency" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_model" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" uuid NOT NULL,
	"model_id" uuid NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"username" text NOT NULL,
	"pfp" text,
	"profile_url" text,
	"attrs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"training_consent_version" text,
	"training_consent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "user_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "versioned_harness" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"harness_id" uuid NOT NULL,
	"version" text NOT NULL,
	"latest" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_key" ADD CONSTRAINT "api_key_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_result_model_cost" ADD CONSTRAINT "benchmark_result_model_cost_result_id_benchmark_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."benchmark_result"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_result_model_cost" ADD CONSTRAINT "benchmark_result_model_cost_provider_model_id_provider_model_id_fk" FOREIGN KEY ("provider_model_id") REFERENCES "public"."provider_model"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_result" ADD CONSTRAINT "benchmark_result_run_id_benchmark_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."benchmark_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_run" ADD CONSTRAINT "benchmark_run_submission_id_benchmark_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."benchmark_submission"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission_model" ADD CONSTRAINT "benchmark_submission_model_submission_id_benchmark_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."benchmark_submission"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission_model" ADD CONSTRAINT "benchmark_submission_model_provider_model_id_provider_model_id_fk" FOREIGN KEY ("provider_model_id") REFERENCES "public"."provider_model"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission_task" ADD CONSTRAINT "benchmark_submission_task_submission_id_benchmark_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."benchmark_submission"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission_task" ADD CONSTRAINT "benchmark_submission_task_task_id_benchmark_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."benchmark_task"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission" ADD CONSTRAINT "benchmark_submission_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission" ADD CONSTRAINT "benchmark_submission_benchmark_id_benchmark_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmark"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission" ADD CONSTRAINT "benchmark_submission_primary_provider_model_id_provider_model_id_fk" FOREIGN KEY ("primary_provider_model_id") REFERENCES "public"."provider_model"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission" ADD CONSTRAINT "benchmark_submission_harness_config_id_harness_config_id_fk" FOREIGN KEY ("harness_config_id") REFERENCES "public"."harness_config"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_submission" ADD CONSTRAINT "benchmark_submission_variant_id_benchmark_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."benchmark_variant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_task_result" ADD CONSTRAINT "benchmark_task_result_result_id_benchmark_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."benchmark_result"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_task_result" ADD CONSTRAINT "benchmark_task_result_task_id_benchmark_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."benchmark_task"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_task_run" ADD CONSTRAINT "benchmark_task_run_run_id_benchmark_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."benchmark_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_task_run" ADD CONSTRAINT "benchmark_task_run_task_id_benchmark_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."benchmark_task"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_task" ADD CONSTRAINT "benchmark_task_benchmark_id_benchmark_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmark"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_task" ADD CONSTRAINT "benchmark_task_category_id_benchmark_task_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."benchmark_task_category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_variant_task" ADD CONSTRAINT "benchmark_variant_task_variant_id_benchmark_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."benchmark_variant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_variant_task" ADD CONSTRAINT "benchmark_variant_task_task_id_benchmark_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."benchmark_task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_variant" ADD CONSTRAINT "benchmark_variant_benchmark_id_benchmark_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmark"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_config" ADD CONSTRAINT "harness_config_versioned_harness_id_versioned_harness_id_fk" FOREIGN KEY ("versioned_harness_id") REFERENCES "public"."versioned_harness"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model" ADD CONSTRAINT "model_creator_id_model_creator_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."model_creator"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_model_api_cost" ADD CONSTRAINT "provider_model_api_cost_provider_model_id_provider_model_id_fk" FOREIGN KEY ("provider_model_id") REFERENCES "public"."provider_model"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_model" ADD CONSTRAINT "provider_model_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_model" ADD CONSTRAINT "provider_model_model_id_model_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."model"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versioned_harness" ADD CONSTRAINT "versioned_harness_harness_id_harness_id_fk" FOREIGN KEY ("harness_id") REFERENCES "public"."harness"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_key_user_id_idx" ON "api_key" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_result_model_cost_result_model_uq" ON "benchmark_result_model_cost" USING btree ("result_id","provider_model_id");--> statement-breakpoint
CREATE INDEX "benchmark_result_model_cost_result_id_idx" ON "benchmark_result_model_cost" USING btree ("result_id");--> statement-breakpoint
CREATE INDEX "benchmark_result_model_cost_provider_model_id_idx" ON "benchmark_result_model_cost" USING btree ("provider_model_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_result_run_id_uq" ON "benchmark_result" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "benchmark_result_score_idx" ON "benchmark_result" USING btree ("score");--> statement-breakpoint
CREATE INDEX "benchmark_result_duration_ms_idx" ON "benchmark_result" USING btree ("duration_ms");--> statement-breakpoint
CREATE INDEX "benchmark_result_cost_usd_idx" ON "benchmark_result" USING btree ("cost_usd");--> statement-breakpoint
CREATE INDEX "benchmark_run_submission_id_idx" ON "benchmark_run" USING btree ("submission_id","completed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_submission_model_sub_model_role_uq" ON "benchmark_submission_model" USING btree ("submission_id","provider_model_id","role");--> statement-breakpoint
CREATE INDEX "benchmark_submission_model_submission_id_idx" ON "benchmark_submission_model" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_model_provider_model_id_idx" ON "benchmark_submission_model" USING btree ("provider_model_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_submission_task_submission_task_uq" ON "benchmark_submission_task" USING btree ("submission_id","task_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_task_submission_id_idx" ON "benchmark_submission_task" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_user_id_idx" ON "benchmark_submission" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_benchmark_id_idx" ON "benchmark_submission" USING btree ("benchmark_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_primary_provider_model_id_idx" ON "benchmark_submission" USING btree ("primary_provider_model_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_harness_config_id_idx" ON "benchmark_submission" USING btree ("harness_config_id");--> statement-breakpoint
CREATE INDEX "benchmark_submission_variant_id_idx" ON "benchmark_submission" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_task_result_result_task_uq" ON "benchmark_task_result" USING btree ("result_id","task_id");--> statement-breakpoint
CREATE INDEX "benchmark_task_result_result_id_idx" ON "benchmark_task_result" USING btree ("result_id");--> statement-breakpoint
CREATE INDEX "benchmark_task_result_task_id_idx" ON "benchmark_task_result" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "benchmark_task_run_run_id_idx" ON "benchmark_task_run" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_task_benchmark_name_uq" ON "benchmark_task" USING btree ("benchmark_id","name");--> statement-breakpoint
CREATE INDEX "benchmark_task_benchmark_id_idx" ON "benchmark_task" USING btree ("benchmark_id");--> statement-breakpoint
CREATE INDEX "benchmark_task_category_id_idx" ON "benchmark_task" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "benchmark_variant_task_task_id_idx" ON "benchmark_variant_task" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_variant_benchmark_name_uq" ON "benchmark_variant" USING btree ("benchmark_id","name");--> statement-breakpoint
CREATE INDEX "benchmark_variant_benchmark_id_idx" ON "benchmark_variant" USING btree ("benchmark_id");--> statement-breakpoint
CREATE UNIQUE INDEX "harness_config_versioned_hash_uq" ON "harness_config" USING btree ("versioned_harness_id","content_hash");--> statement-breakpoint
CREATE INDEX "harness_config_content_hash_idx" ON "harness_config" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "harness_config_versioned_harness_id_idx" ON "harness_config" USING btree ("versioned_harness_id");--> statement-breakpoint
CREATE INDEX "model_creator_id_idx" ON "model" USING btree ("creator_id");--> statement-breakpoint
CREATE INDEX "provider_model_api_cost_provider_model_id_idx" ON "provider_model_api_cost" USING btree ("provider_model_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_model_provider_model_uq" ON "provider_model" USING btree ("provider_id","model_id");--> statement-breakpoint
CREATE INDEX "provider_model_provider_id_idx" ON "provider_model" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "provider_model_model_id_idx" ON "provider_model" USING btree ("model_id");--> statement-breakpoint
CREATE UNIQUE INDEX "versioned_harness_harness_version_uq" ON "versioned_harness" USING btree ("harness_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "versioned_harness_one_latest_idx" ON "versioned_harness" USING btree ("harness_id") WHERE latest = true;