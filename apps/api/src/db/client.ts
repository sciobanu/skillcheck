import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

// db-f1-micro allows about 25 connections, and the old and new revisions
// overlap during a rollout.
export const SERVER_POOL_MAX = 5;

export function createDb(url: string, options: { max?: number } = {}) {
  return drizzle(postgres(url, options), { schema });
}

export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface DbContext {
  workspaceId?: string;
  userId?: string;
}

/**
 * Runs `fn` in a transaction with the RLS settings applied (transaction-local).
 * A setting left unset matches no rows.
 */
export function withContext<T>(db: Db, ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    if (ctx.workspaceId !== undefined) {
      await tx.execute(sql`select set_config('app.workspace_id', ${ctx.workspaceId}, true)`);
    }
    if (ctx.userId !== undefined) {
      await tx.execute(sql`select set_config('app.user_id', ${ctx.userId}, true)`);
    }
    return fn(tx);
  });
}

export function withWorkspace<T>(db: Db, workspaceId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withContext(db, { workspaceId }, fn);
}

export function withUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withContext(db, { userId }, fn);
}

/**
 * Runs `fn` in a transaction with `app.platform_admin` on (transaction-local), which
 * opens read access to workspaces, memberships and workspace_activity and full access to usage, nothing else.
 * Call only after `requirePlatformAdmin`.
 */
export function withPlatform<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.platform_admin', 'on', true)`);
    return fn(tx);
  });
}
