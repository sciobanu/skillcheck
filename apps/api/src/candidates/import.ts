import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withWorkspace } from "../db/client.js";
import { candidates, invitations, projects } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { invite, requireVerifiedEmail } from "./invitations.js";
import { createCandidate, MAX_EMAIL, MAX_NAME, type ExtraTime } from "./service.js";

export const MAX_IMPORT_ROWS = 500;

export const importBody = z.object({
  rows: z
    .array(
      z.object({
        line: z.number().int().positive(),
        name: z.string(),
        email: z.string(),
        projects: z.array(z.string()),
        extraTime: z.string(),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_ROWS),
});

export type ImportRow = z.infer<typeof importBody>["rows"][number];
export type ImportRowResult = {
  line: number;
  status: "created" | "existing" | "error";
  errors: string[];
  warnings: string[];
  invited: number;
};
export type ImportResult = { rows: ImportRowResult[] };

const EXTRA_TIMES = new Set(["0", "25", "50", "100"]);
const emailSchema = z.email();

/**
 * Validates every row again (the web app's parsing is not trusted) and processes them in order.
 * When the monthly email limit is hit, the rest of that row's invitations and all later rows are reported, not done.
 */
export async function importCandidates(
  app: FastifyInstance,
  userId: string,
  workspaceId: string,
  rows: ImportRow[],
): Promise<ImportResult> {
  await requireVerifiedEmail(app, userId);
  const allProjects = await withWorkspace(app.db, workspaceId, (tx) => tx.select().from(projects));
  const byName = new Map(allProjects.map((p) => [p.name.trim().toLowerCase(), p]));
  const firstLine = new Map<string, number>();
  const results: ImportRowResult[] = [];
  let limitMessage: string | null = null;

  for (const row of rows) {
    const result: ImportRowResult = { line: row.line, status: "error", errors: [], warnings: [], invited: 0 };
    results.push(result);

    const name = row.name.trim();
    const email = row.email.trim();
    if (name.length === 0 || name.length > MAX_NAME) result.errors.push("missing name");
    if (email.length > MAX_EMAIL || !emailSchema.safeParse(email).success) {
      result.errors.push("invalid email");
    } else {
      const key = email.toLowerCase();
      const earlier = firstLine.get(key);
      if (earlier !== undefined) result.errors.push(`email repeated from line ${earlier}`);
      else firstLine.set(key, row.line);
    }
    if (result.errors.length > 0) continue;
    if (limitMessage) {
      result.errors.push(limitMessage);
      continue;
    }

    const extra = row.extraTime.replace(/^\s*\+?\s*/, "").replace(/\s*%?\s*$/, "");
    let extraTime: ExtraTime = 0;
    if (extra !== "" && !EXTRA_TIMES.has(extra)) result.warnings.push("extra time must be 25, 50 or 100");
    else extraTime = Number(extra || 0) as ExtraTime;

    const { candidateId, invitedTo, created } = await withWorkspace(app.db, workspaceId, async (tx) => {
      const [found] = await tx.select().from(candidates).where(eq(candidates.email, email));
      if (found) {
        const invited = await tx
          .select({ projectId: invitations.projectId })
          .from(invitations)
          .where(eq(invitations.candidateId, found.id));
        return { candidateId: found.id, invitedTo: new Set(invited.map((i) => i.projectId)), created: false };
      }
      const view = await createCandidate(tx, workspaceId, app.now(), { name, email, extraTime });
      return { candidateId: view.id, invitedTo: new Set<string>(), created: true };
    });
    result.status = created ? "created" : "existing";
    if (!created) result.warnings.push("already a candidate: name and extra time not changed");

    const seen = new Set<string>();
    for (const raw of row.projects) {
      const projectName = raw.trim();
      const pkey = projectName.toLowerCase();
      if (projectName === "" || seen.has(pkey)) continue;
      seen.add(pkey);
      const project = byName.get(pkey);
      if (!project) result.warnings.push(`no project “${projectName}”`);
      else if (project.archived || !project.assessment) result.warnings.push(`“${project.name}” takes no invitations`);
      else if (invitedTo.has(project.id)) result.warnings.push(`already invited to “${project.name}”`);
      else {
        try {
          await invite(app, userId, workspaceId, candidateId, project.id);
          result.invited += 1;
        } catch (err) {
          if (!(err instanceof HttpError) || err.status !== 429) throw err;
          limitMessage = err.message;
          result.warnings.push(err.message);
          break;
        }
      }
    }
  }
  return { rows: results };
}
