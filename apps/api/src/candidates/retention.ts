import { sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";

/**
 * Deletes the workspace's candidates nothing happened to for its `retention_months` (calendar months): the latest
 * of the candidate's creation, any invitation's creation or sending and any submission is older than that, and no
 * attempt is in progress. Invitations, attempts and decisions go with them (foreign keys cascade). Returns how many
 * candidates were deleted.
 */
export async function deleteExpiredCandidates(tx: Tx, workspaceId: string, now: number): Promise<number> {
  const rows = await tx.execute(sql`
    delete from candidates c
    using workspaces w
    where c.workspace_id = ${workspaceId} and w.id = c.workspace_id
      and not exists (
        select 1 from invitations i join attempts a on a.invitation_id = i.id
        where i.candidate_id = c.id and a.status = 'in_progress')
      and greatest(
        c.created_at,
        (select max(greatest(i.created_at, i.sent_at)) from invitations i where i.candidate_id = c.id),
        (select max(to_timestamp((a.clock->>'submittedAt')::bigint / 1000.0))
           from invitations i join attempts a on a.invitation_id = i.id
          where i.candidate_id = c.id)
      ) < to_timestamp(${now}::bigint / 1000.0) - make_interval(months => w.retention_months)
    returning c.id`);
  return rows.length;
}
