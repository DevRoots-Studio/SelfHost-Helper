CREATE TABLE "service_automation" (
	"service_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"git_mode" text DEFAULT 'off' NOT NULL,
	"git_branch" text,
	"git_interval_minutes" integer DEFAULT 5 NOT NULL,
	"git_last_checked_at" bigint,
	"git_error" text,
	"git_failures" integer DEFAULT 0 NOT NULL,
	"git_seen_commit" text,
	"git_pending" jsonb,
	"schedule" jsonb,
	"schedule_next_run_at" bigint,
	"schedule_last_run_at" bigint,
	"schedule_last_result" text,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "source_revision" jsonb;--> statement-breakpoint
CREATE INDEX "service_automation_workspace_idx" ON "service_automation" USING btree ("workspace_id");