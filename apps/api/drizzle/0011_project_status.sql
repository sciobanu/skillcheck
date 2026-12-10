ALTER TABLE "projects" ADD COLUMN "status" text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "status_changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "status_before_delete" text;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_status_check" CHECK ("projects"."status" IN ('draft', 'ready', 'active', 'suspended', 'archived', 'deleted'));--> statement-breakpoint
-- Existing projects get their state (written by hand). The migration runs as the table's owner, which FORCE ROW LEVEL
-- SECURITY would hold to the policies (no context here, so 0 rows); rls.sql forces it again right after the migrations.
ALTER TABLE "projects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE projects SET status = CASE WHEN archived THEN 'archived' WHEN assessment IS NOT NULL THEN 'active' ELSE 'draft' END, status_changed_at = created_at;