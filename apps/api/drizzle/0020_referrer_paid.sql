ALTER TABLE "referrals" ADD COLUMN "referrer_paid_at" timestamp with time zone;--> statement-breakpoint
UPDATE "referrals" SET "referrer_paid_at" = "rewarded_at" WHERE "rewarded_at" IS NOT NULL;--> statement-breakpoint
UPDATE "referrals" SET "email" = NULL WHERE "signed_up_at" IS NOT NULL;
