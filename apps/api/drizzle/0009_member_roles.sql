ALTER TABLE "memberships" ADD COLUMN "role" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_check" CHECK ("memberships"."role" IN ('admin', 'member'));--> statement-breakpoint
-- Every existing non-owner member becomes an admin (written by hand). The migration runs as the table's owner, which
-- FORCE ROW LEVEL SECURITY would hold to the policies (no context here, so 0 rows); rls.sql forces it again right
-- after the migrations.
ALTER TABLE "memberships" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE memberships SET role = 'admin' WHERE NOT is_owner;
