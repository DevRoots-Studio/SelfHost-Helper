CREATE TABLE "service_metrics" (
	"service_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"resolution" text NOT NULL,
	"at" bigint NOT NULL,
	"cpu_avg" integer NOT NULL,
	"cpu_max" integer NOT NULL,
	"memory_avg" bigint NOT NULL,
	"memory_max" bigint NOT NULL,
	"samples" integer NOT NULL,
	CONSTRAINT "service_metrics_service_id_resolution_at_pk" PRIMARY KEY("service_id","resolution","at")
);
--> statement-breakpoint
CREATE INDEX "service_metrics_sweep_idx" ON "service_metrics" USING btree ("resolution","at");