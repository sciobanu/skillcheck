CREATE TABLE "workspace_activity" (
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	CONSTRAINT "workspace_activity_workspace_id_day_pk" PRIMARY KEY("workspace_id","day")
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "first_assessment_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "first_invite_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "first_assessed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_activity" ADD CONSTRAINT "workspace_activity_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Backfill the milestones of existing workspaces (written by hand). The migration runs as the tables' owner, which
-- FORCE ROW LEVEL SECURITY would hold to the policies (no context here, so 0 rows); rls.sql forces them again right
-- after the migrations.
ALTER TABLE "workspaces" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "projects" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attempts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "workspaces" w SET
  "first_assessment_at" = (SELECT min(p."uploaded_at") FROM "projects" p WHERE p."workspace_id" = w."id"),
  "first_invite_at" = (SELECT min(i."sent_at") FROM "invitations" i WHERE i."workspace_id" = w."id"),
  "first_assessed_at" = (
    SELECT min(to_timestamp((a."clock"->>'submittedAt')::double precision / 1000))
    FROM "attempts" a
    WHERE a."workspace_id" = w."id" AND a."status" = 'submitted'
  );
