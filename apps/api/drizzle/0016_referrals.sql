CREATE TABLE "referrals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referrer_workspace_id" uuid NOT NULL,
	"email" "citext",
	"invited_by" uuid,
	"sent_at" timestamp with time zone,
	"referred_workspace_id" uuid,
	"company_name" text,
	"signed_up_at" timestamp with time zone,
	"rewarded_at" timestamp with time zone,
	"referrer_credits" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "usage" ADD COLUMN "credits_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "referral_code" text DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 10) NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "referrals_referrer_idx" ON "referrals" USING btree ("referrer_workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_referred" ON "referrals" USING btree ("referred_workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_referrer_email" ON "referrals" USING btree ("referrer_workspace_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_referral_code" ON "workspaces" USING btree ("referral_code");