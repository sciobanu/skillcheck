-- 0020's backfill changed no rows where the migration user does not bypass row-level security (Cloud SQL): referrals
-- forces it. Lifted for the backfill only, as in 0008/0009/0011/0013, so rewarded referrals count as settled and the
-- sweep doesn't pay their referrer again.
ALTER TABLE "referrals" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "referrals" SET "referrer_paid_at" = "rewarded_at" WHERE "rewarded_at" IS NOT NULL AND "referrer_paid_at" IS NULL;--> statement-breakpoint
UPDATE "referrals" SET "email" = NULL WHERE "signed_up_at" IS NOT NULL AND "email" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" FORCE ROW LEVEL SECURITY;
