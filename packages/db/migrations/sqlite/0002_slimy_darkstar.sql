CREATE TABLE `tunnels` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`service_id` text NOT NULL,
	`kind` text NOT NULL,
	`token` text,
	`hostname` text,
	`enabled` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tunnels_service_idx` ON `tunnels` (`service_id`);--> statement-breakpoint
ALTER TABLE `projects` ADD `color` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `icon` text;