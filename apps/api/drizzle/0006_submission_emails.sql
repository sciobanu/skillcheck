ALTER TABLE "attempts" ADD COLUMN "submission_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "notify_submissions" boolean DEFAULT true NOT NULL;