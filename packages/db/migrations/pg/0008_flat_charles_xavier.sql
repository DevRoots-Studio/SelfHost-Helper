ALTER TABLE "service_automation" ADD COLUMN "webhook_id" text;--> statement-breakpoint
ALTER TABLE "service_automation" ADD COLUMN "webhook_secret" text;--> statement-breakpoint
ALTER TABLE "service_automation" ADD COLUMN "webhook_last_at" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "service_automation_webhook_idx" ON "service_automation" USING btree ("webhook_id");