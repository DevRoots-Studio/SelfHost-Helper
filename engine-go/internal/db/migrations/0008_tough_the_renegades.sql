ALTER TABLE `service_automation` ADD `webhook_id` text;--> statement-breakpoint
ALTER TABLE `service_automation` ADD `webhook_secret` text;--> statement-breakpoint
ALTER TABLE `service_automation` ADD `webhook_last_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `service_automation_webhook_idx` ON `service_automation` (`webhook_id`);