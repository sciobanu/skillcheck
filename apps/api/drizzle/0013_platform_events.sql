CREATE TABLE "platform_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"user_id" uuid,
	"workspace_id" uuid,
	"project_name" text,
	"detail" text
);
--> statement-breakpoint
CREATE INDEX "platform_events_at_idx" ON "platform_events" USING btree ("at");--> statement-breakpoint
-- Backfill (written by hand) the last 3 months (the retention) of sign-ups, projects and candidates, so the platform's "last week"
-- charts and activity log start with history. The migration runs as the tables' owner, which FORCE ROW LEVEL
-- SECURITY would hold to the policies (no context here, so 0 rows); rls.sql forces them again right after.
ALTER TABLE "workspaces" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "projects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "candidates" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO platform_events (at, kind, user_id, workspace_id)
SELECT w.created_at, 'account.signed_up',
  (SELECT m.user_id FROM memberships m WHERE m.workspace_id = w.id AND m.is_owner LIMIT 1), w.id
FROM workspaces w WHERE w.created_at > now() - interval '3 months';--> statement-breakpoint
INSERT INTO platform_events (at, kind, workspace_id, project_name)
SELECT p.created_at, 'project.created', p.workspace_id, p.name
FROM projects p WHERE p.created_at > now() - interval '3 months';--> statement-breakpoint
INSERT INTO platform_events (at, kind, workspace_id)
SELECT c.created_at, 'candidate.added', c.workspace_id
FROM candidates c WHERE c.created_at > now() - interval '3 months';
