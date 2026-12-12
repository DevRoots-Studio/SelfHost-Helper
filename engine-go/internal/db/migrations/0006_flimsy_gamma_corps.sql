CREATE TABLE `service_automation` (
	`service_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`git_mode` text DEFAULT 'off' NOT NULL,
	`git_branch` text,
	`git_interval_minutes` integer DEFAULT 5 NOT NULL,
	`git_last_checked_at` integer,
	`git_error` text,
	`git_failures` integer DEFAULT 0 NOT NULL,
	`git_seen_commit` text,
	`git_pending` text,
	`schedule` text,
	`schedule_next_run_at` integer,
	`schedule_last_run_at` integer,
	`schedule_last_result` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `service_automation_workspace_idx` ON `service_automation` (`workspace_id`);--> statement-breakpoint
ALTER TABLE `deployments` ADD `source_revision` text;