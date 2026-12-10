import type { Db } from "../db/client.js";
import { asOwner } from "./settings.js";

/** The data-processing agreement in force; stored with each acceptance. */
export const DPA_VERSION = "2026-12-placeholder";

/** The acceptance that sign-up stores, and that the owner of an older workspace gives later. */
export const dpaAcceptance = (now: number) => ({ dpaAcceptedAt: new Date(now), dpaVersion: DPA_VERSION });

/** The owner accepts the agreement for the workspace. */
export async function acceptDpa(db: Db, workspaceId: string, userId: string, now: number): Promise<void> {
  await asOwner(db, workspaceId, userId, () => dpaAcceptance(now));
}
