CREATE TABLE "deployments" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"service_id" text NOT NULL,
	"number" integer NOT NULL,
	"trigger" text NOT NULL,
	"plan" jsonb NOT NULL,
	"state" text NOT NULL,
	"error" text,
	"created_by_user_id" text,
	"created_at" bigint NOT NULL,
	"started_at" bigint,
	"finished_at" bigint
);
--> statement-breakpoint
CREATE TABLE "env_vars" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"service_id" text NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"secret" boolean NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"driver" text NOT NULL,
	"source" jsonb NOT NULL,
	"plan" jsonb,
	"restart_policy" text NOT NULL,
	"auto_start" boolean NOT NULL,
	"port" integer,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "deployments_service_number_idx" ON "deployments" USING btree ("service_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "env_vars_service_key_idx" ON "env_vars" USING btree ("service_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_workspace_slug_idx" ON "projects" USING btree ("workspace_id","slug");--> statement-breakpoint
CREATE INDEX "services_project_idx" ON "services" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "services_port_idx" ON "services" USING btree ("port");