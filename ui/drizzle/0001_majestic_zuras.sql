CREATE TYPE "public"."submission_outcome" AS ENUM('denied', 'voided', 'scored', 'error');--> statement-breakpoint
CREATE TYPE "public"."submission_stage" AS ENUM('static', 'judge', 'budget', 'smoke', 'integrity', 'scored');--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"pr" integer,
	"author" text NOT NULL,
	"entry_name" text,
	"head_sha" text,
	"submission_sha" text,
	"latest_stage" "submission_stage" NOT NULL,
	"latest_outcome" "submission_outcome" NOT NULL,
	"latest_reason" text,
	"latest_detail" text,
	"latest_run_at" timestamp with time zone,
	"findings" jsonb,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "task_results" (
	"run_id" text NOT NULL,
	"trial_index" integer NOT NULL,
	"task_id" text NOT NULL,
	"passed" boolean NOT NULL,
	CONSTRAINT "task_results_run_id_trial_index_task_id_pk" PRIMARY KEY("run_id","trial_index","task_id")
);
--> statement-breakpoint
CREATE TABLE "trials" (
	"run_id" text NOT NULL,
	"trial_index" integer NOT NULL,
	"pass_count" integer NOT NULL,
	"n_errors" integer,
	"billed_usd" real NOT NULL,
	"input_tokens" bigint,
	"output_tokens" bigint,
	"cache_read_tokens" bigint,
	"generation_ids" text[],
	CONSTRAINT "trials_run_id_trial_index_pk" PRIMARY KEY("run_id","trial_index")
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "submission_id" text;--> statement-breakpoint
ALTER TABLE "task_results" ADD CONSTRAINT "task_results_trial_fk" FOREIGN KEY ("run_id","trial_index") REFERENCES "public"."trials"("run_id","trial_index") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trials" ADD CONSTRAINT "trials_run_id_runs_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submissions_author_idx" ON "submissions" USING btree ("author");--> statement-breakpoint
CREATE INDEX "submissions_outcome_idx" ON "submissions" USING btree ("latest_outcome");--> statement-breakpoint
CREATE INDEX "submissions_reason_idx" ON "submissions" USING btree ("latest_reason");--> statement-breakpoint
CREATE INDEX "task_results_task_idx" ON "task_results" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;