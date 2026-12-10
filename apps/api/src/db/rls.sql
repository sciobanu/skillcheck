-- Applied after the migrations, as the database owner. Idempotent.
-- The skillcheck_app role is created WITHOUT a password; set one out of band
-- (test helper / compose init for local use, a secret store elsewhere).
--
-- On Cloud SQL the migrations run as `postgres`, which is NOT a superuser and
-- has no BYPASSRLS. workspaces and memberships use FORCE ROW LEVEL SECURITY,
-- so a future data migration (UPDATE/DELETE/INSERT ... SELECT) on those tables
-- must set the RLS context (app.workspace_id / app.user_id) first; without it
-- the statement silently touches 0 rows.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'skillcheck_app') THEN
    CREATE ROLE skillcheck_app LOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO skillcheck_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO skillcheck_app;
-- Less than that where the app never needs it, so a bug or an injected statement can't either: accounts and
-- companies are never deleted (a deleted one stays as a marked row), attempts go only with their project (the
-- cascade runs as the owner), the platform log is append-only and activity days are only ever added.
REVOKE DELETE ON users, workspaces, attempts FROM skillcheck_app;
REVOKE UPDATE ON platform_events FROM skillcheck_app;
REVOKE UPDATE, DELETE ON workspace_activity FROM skillcheck_app;

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
ALTER TABLE candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidates FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_activity FORCE ROW LEVEL SECURITY;
ALTER TABLE member_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_events FORCE ROW LEVEL SECURITY;
ALTER TABLE company_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_invitations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ws_select ON workspaces;
DROP POLICY IF EXISTS ws_write ON workspaces;
DROP POLICY IF EXISTS ms_select ON memberships;
DROP POLICY IF EXISTS ms_write ON memberships;
DROP POLICY IF EXISTS pr_all ON projects;
DROP POLICY IF EXISTS ca_all ON candidates;
DROP POLICY IF EXISTS in_all ON invitations;
DROP POLICY IF EXISTS at_all ON attempts;
DROP POLICY IF EXISTS rv_all ON reviews;
DROP POLICY IF EXISTS us_all ON usage;
DROP POLICY IF EXISTS wa_all ON workspace_activity;
DROP POLICY IF EXISTS mi_all ON member_invitations;
DROP POLICY IF EXISTS pa_ws_read ON workspaces;
DROP POLICY IF EXISTS pa_ms_read ON memberships;
DROP POLICY IF EXISTS pa_us_all ON usage;
DROP POLICY IF EXISTS pa_wa_read ON workspace_activity;
DROP POLICY IF EXISTS pe_insert ON platform_events;
DROP POLICY IF EXISTS pa_pe_all ON platform_events;
DROP POLICY IF EXISTS pa_ci_all ON company_invitations;
DROP POLICY IF EXISTS ci_link ON company_invitations;

-- app.workspace_id / app.user_id are transaction-local settings; NULLIF turns the
-- empty string left by an unset setting into NULL, which matches no row.

-- Reads: the current workspace, or any workspace the current user belongs to.
CREATE POLICY ws_select ON workspaces FOR SELECT
  USING (
    id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    OR id IN (
      SELECT workspace_id FROM memberships
      WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  );
-- Writes: only the current workspace.
CREATE POLICY ws_write ON workspaces FOR ALL
  USING (id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY ms_select ON memberships FOR SELECT
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  );
CREATE POLICY ms_write ON memberships FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY pr_all ON projects FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY ca_all ON candidates FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY in_all ON invitations FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY at_all ON attempts FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY rv_all ON reviews FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY us_all ON usage FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY wa_all ON workspace_activity FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

CREATE POLICY mi_all ON member_invitations FOR ALL
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

-- Platform admin (the Vettora operator): app.platform_admin = 'on' is set only by
-- the platform routes after the role check (withPlatform). It opens the company
-- list, the usage counts and (read-only) the activity days for the funnel; no other
-- table gets a platform policy, so candidates, invitations, member invitations,
-- attempts, reviews and projects stay closed.
CREATE POLICY pa_ws_read ON workspaces FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
CREATE POLICY pa_ms_read ON memberships FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
CREATE POLICY pa_us_all ON usage FOR ALL
  USING (current_setting('app.platform_admin', true) = 'on')
  WITH CHECK (current_setting('app.platform_admin', true) = 'on');
CREATE POLICY pa_wa_read ON workspace_activity FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');

-- platform_events: any request may record what its user did; only the platform admin reads it (and the sweep
-- deletes rows older than 3 months).
CREATE POLICY pe_insert ON platform_events FOR INSERT WITH CHECK (true);
CREATE POLICY pa_pe_all ON platform_events FOR ALL
  USING (current_setting('app.platform_admin', true) = 'on')
  WITH CHECK (current_setting('app.platform_admin', true) = 'on');

-- company_invitations: the platform admin sends and lists them; an invitation link (its MAC checked first, as for a
-- member invitation) opens only its own row, through app.company_invitation_id, to show and accept it at sign-up.
CREATE POLICY pa_ci_all ON company_invitations FOR ALL
  USING (current_setting('app.platform_admin', true) = 'on')
  WITH CHECK (current_setting('app.platform_admin', true) = 'on');
CREATE POLICY ci_link ON company_invitations FOR ALL
  USING (id = NULLIF(current_setting('app.company_invitation_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.company_invitation_id', true), '')::uuid);

-- referrals: each row is seen by the company that invited and the company that joined. A referral link (its code
-- set as app.referral_code) opens only the inviting company's row of workspaces, read-only, to name it at sign-up
-- and record the referral. The platform admin reads the rows and the sweep deletes unanswered email invitations.
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE referrals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rf_all ON referrals;
DROP POLICY IF EXISTS pa_rf_all ON referrals;
DROP POLICY IF EXISTS ws_ref ON workspaces;
CREATE POLICY rf_all ON referrals FOR ALL
  USING (
    referrer_workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    OR referred_workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
  )
  WITH CHECK (
    referrer_workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    OR referred_workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
  );
CREATE POLICY pa_rf_all ON referrals FOR ALL
  USING (current_setting('app.platform_admin', true) = 'on')
  WITH CHECK (current_setting('app.platform_admin', true) = 'on');
CREATE POLICY ws_ref ON workspaces FOR SELECT
  USING (referral_code = NULLIF(current_setting('app.referral_code', true), ''));
