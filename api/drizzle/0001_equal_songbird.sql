CREATE TABLE "benchmark_baseline" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"baseline_pass" numeric NOT NULL,
	"baseline_run_id" uuid,
	"frozen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "benchmark_baseline" ADD CONSTRAINT "benchmark_baseline_benchmark_id_benchmark_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmark"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_baseline" ADD CONSTRAINT "benchmark_baseline_variant_id_benchmark_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."benchmark_variant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_baseline" ADD CONSTRAINT "benchmark_baseline_baseline_run_id_benchmark_run_id_fk" FOREIGN KEY ("baseline_run_id") REFERENCES "public"."benchmark_run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_baseline_benchmark_variant_uq" ON "benchmark_baseline" USING btree ("benchmark_id","variant_id");--> statement-breakpoint
CREATE INDEX "benchmark_baseline_variant_id_idx" ON "benchmark_baseline" USING btree ("variant_id");