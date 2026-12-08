CREATE TABLE `service_metrics` (
	`service_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`resolution` text NOT NULL,
	`at` integer NOT NULL,
	`cpu_avg` integer NOT NULL,
	`cpu_max` integer NOT NULL,
	`memory_avg` integer NOT NULL,
	`memory_max` integer NOT NULL,
	`samples` integer NOT NULL,
	PRIMARY KEY(`service_id`, `resolution`, `at`)
);
--> statement-breakpoint
CREATE INDEX `service_metrics_sweep_idx` ON `service_metrics` (`resolution`,`at`);