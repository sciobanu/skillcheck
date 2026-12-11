# Restoring the database

This runbook restores Vettora's database from a backup into a **new** Cloud SQL instance, runs the sweep against it, checks it, and only then switches the app over. The live instance is never overwritten before the copy has been checked.

Placeholders: `<project>` is the Google Cloud project ID (`SKILLCHECK_PROJECT`), `<region>` its region (`SKILLCHECK_REGION`, default `europe-west1`). The restored instance is called `skillcheck-restore` below, so its connection name, written `<restored connection name>`, is `<project>:<region>:skillcheck-restore`. Use another name if that one is taken (a deleted instance's name stays reserved for about a week).

You need `gcloud` signed in as a project owner, the [Cloud SQL Auth Proxy](https://cloud.google.com/sql/docs/postgres/sql-proxy) (`cloud-sql-proxy`) and `psql`.

## What is backed up

Set in `infra/database.tf` on the instance `skillcheck` (PostgreSQL 16):

- an automatic backup every day, the newest **30** kept;
- **point-in-time recovery**: the write-ahead log is kept (7 days on the Enterprise edition), so the database can be restored to any moment in that window, to the second.

A backup holds the whole instance: the `skillcheck` database and the roles with their passwords (`postgres`, `skillcheck_app`). The secrets in Secret Manager therefore still match after a restore, unless a password was changed after the backup.

Nothing else holds company or candidate data: the app's logs carry no emails, tokens or answers, and Cloud Run's own request logs of the server and of the temporary `skillcheck-restore` copy below, whose URLs carry link tokens, are not kept (the log exclusion in `infra/monitoring.tf`).

## 1. Restore into a new instance

Pick one of the two ways.

**To a moment in time** (the usual case: undo a bad change or a deletion). Clone the live instance as it was at that moment, in UTC:

```bash
gcloud sql instances clone skillcheck skillcheck-restore \
  --point-in-time '2026-01-31T08:00:00Z' --project <project>
```

**From a daily backup** (the moment is older than the point-in-time window, or the live instance is damaged). List the backups, create an empty instance with the live one's settings, then restore the chosen backup into it. The new instance's disk must be at least as large as the live one's, or the restore is refused; the live disk grows on its own, so read its current size (in GB) first and use it for `--storage-size`:

```bash
gcloud sql backups list --instance skillcheck --project <project>

gcloud sql instances describe skillcheck --project <project> --format 'value(settings.dataDiskSizeGb)'

gcloud sql instances create skillcheck-restore \
  --database-version POSTGRES_16 --edition enterprise --tier db-f1-micro \
  --region <region> --storage-type SSD --storage-size <live disk size in GB> --storage-auto-increase \
  --ssl-mode ENCRYPTED_ONLY --project <project>

gcloud sql backups restore <backup ID> --restore-instance skillcheck-restore \
  --backup-instance skillcheck --project <project>
```

Both take several minutes. Write down which backup or moment you used and when you started: the drill table below wants them.

## 2. Run the sweep against it before any use

Data deleted since the backup (candidates past their retention, spec 5.8) is in the copy again. The sweep deletes it again, and closes attempts whose time ran out. Run it before anyone looks at the copy and before switching over.

The sweep job `skillcheck-sweep` is wired to the live instance, and an execution cannot change its Cloud SQL connection, so a temporary copy of the job runs it. The copy uses the same image, service account and database user (`skillcheck_app`, so row-level security applies), and an SMTP address that does not exist: it sends no email, so members are not mailed twice about submissions they already heard of. (Its submission emails fail and stay pending; after a switch-over the hourly sweep sends the ones from the last 24 hours.)

```bash
image="$(gcloud run services describe skillcheck --region <region> --project <project> \
  --format 'value(spec.template.spec.containers[0].image)')"

gcloud run jobs create skillcheck-sweep-restore --image "$image" \
  --command node --args dist/sweep.js \
  --service-account skillcheck-run@<project>.iam.gserviceaccount.com \
  --set-cloudsql-instances <restored connection name> \
  --set-env-vars DB_HOST=/cloudsql/<restored connection name>,DB_NAME=skillcheck,DB_USER=skillcheck_app,APP_URL=http://localhost:8080,MAIL_FROM=no-reply@example.invalid,SMTP_URL=smtp://127.0.0.1:1 \
  --set-secrets DB_PASSWORD=skillcheck-db-app-password:latest,SESSION_SECRET=skillcheck-session-secret:latest,KEY_SECRET=skillcheck-key-secret:latest \
  --max-retries 0 --task-timeout 900s --region <region> --project <project>

gcloud run jobs execute skillcheck-sweep-restore --wait --region <region> --project <project>
```

Read its log: the last line, `sweep finished`, has the counts (`deleted` = candidates deleted again, `failed` must be 0):

```bash
gcloud logging read 'resource.type=cloud_run_job AND resource.labels.job_name=skillcheck-sweep-restore' \
  --project <project> --limit 20
```

The sweep cannot redo "Delete everything about this email address" requests answered after the backup's moment: nothing records them. Redo any you know of in the app after switching over.

## 3. Check it

**Row counts.** Start the proxy in one terminal:

```bash
cloud-sql-proxy --port 6543 <restored connection name>
```

In another, count workspaces, candidates and attempts. Row-level security hides every row unless the context is set, so the counts loop over the workspaces:

```bash
PGPASSWORD="$(gcloud secrets versions access latest --secret skillcheck-db-app-password --project <project>)" \
  psql "host=127.0.0.1 port=6543 dbname=skillcheck user=skillcheck_app" <<'SQL'
DO $$
DECLARE w uuid; ws bigint := 0; c bigint := 0; a bigint := 0; n bigint;
BEGIN
  PERFORM set_config('app.platform_admin', 'on', true);
  FOR w IN SELECT id FROM workspaces LOOP
    ws := ws + 1;
    PERFORM set_config('app.workspace_id', w::text, true);
    SELECT count(*) INTO n FROM candidates; c := c + n;
    SELECT count(*) INTO n FROM attempts; a := a + n;
  END LOOP;
  RAISE NOTICE 'workspaces %, candidates %, attempts %', ws, c, a;
END $$;
SQL
```

Run the same against the live instance (`cloud-sql-proxy --port 6543 <project>:<region>:skillcheck`) and compare: the copy should have about the same numbers, minus what changed after the backup's moment. Zero rows everywhere means the restore or the password is wrong.

**The app on the restored database.** Start a temporary, private copy of the server on it (no public access, no email), and reach it through `gcloud`'s local proxy:

```bash
gcloud run deploy skillcheck-restore --image "$image" --no-allow-unauthenticated \
  --service-account skillcheck-run@<project>.iam.gserviceaccount.com \
  --set-cloudsql-instances <restored connection name> --max-instances 1 \
  --set-env-vars DB_HOST=/cloudsql/<restored connection name>,DB_NAME=skillcheck,DB_USER=skillcheck_app,APP_URL=http://localhost:8080,WEB_DIST=/app/web,MAIL_FROM=no-reply@example.invalid,SMTP_URL=smtp://127.0.0.1:1 \
  --set-secrets DB_PASSWORD=skillcheck-db-app-password:latest,SESSION_SECRET=skillcheck-session-secret:latest,KEY_SECRET=skillcheck-key-secret:latest \
  --region <region> --project <project>

gcloud run services proxy skillcheck-restore --port 8080 --region <region> --project <project>
```

Then `curl -fsS http://localhost:8080/api/health` must answer `{"ok":true}`, and in a browser at `http://localhost:8080` you can sign in with your own account and see your company's projects and candidates as of the backup's moment.

## 4. Switch over

Only for a real restore; a drill goes straight to clean-up. The app moves to the restored instance, which has been swept and checked; data is never copied back into the live instance, because that would put un-swept data in front of the running app.

Change `name` in `infra/database.tf` to `skillcheck-restore`, commit, swap the instance and its database in the Terraform state, then deploy:

```bash
terraform -chdir=infra init -backend-config="bucket=$SKILLCHECK_STATE_BUCKET"
terraform -chdir=infra state rm google_sql_database.skillcheck google_sql_database_instance.main
terraform -chdir=infra import <the deploy's -var options> google_sql_database_instance.main projects/<project>/instances/skillcheck-restore
terraform -chdir=infra import <the deploy's -var options> google_sql_database.skillcheck projects/<project>/instances/skillcheck-restore/databases/skillcheck
scripts/deploy.sh
```

The deploy points the server, the migration job and the sweep job at the new instance. Trade-offs: no data is copied and the switch takes minutes; but the instance name in the code changes, the old instance `skillcheck` stays (with deletion protection, and its own backups) until you delete it by hand, and the switch must be done carefully in the state. Everything written to the old instance after the backup's moment is lost. The restored instance starts its own backup history; keep the old instance until the new one has a few daily backups.

## 5. Clean up

```bash
gcloud run services delete skillcheck-restore --region <region> --project <project>
gcloud run jobs delete skillcheck-sweep-restore --region <region> --project <project>
# Not after a switch-over to skillcheck-restore: then this is the live instance.
gcloud sql instances patch skillcheck-restore --no-deletion-protection --project <project>
gcloud sql instances delete skillcheck-restore --project <project>
```

Stop the proxies (`cloud-sql-proxy`, `gcloud run services proxy`). A clone copies the live instance's deletion protection, hence the `patch` first.

## Drills

Restore into a new instance, run the sweep, check, clean up (steps 1, 2, 3 and 5), at least once a quarter and after any change to the database setup. Record each one here.

| Date | Backup used | Duration | Result |
|---|---|---|---|
| [owner: first drill after the Plan 5 deploy] | | | |
