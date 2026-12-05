import { ZodError } from 'zod';
import type { ChangeRecord, Mutation, MutationResult, PullResponse } from '@ridemesh/shared';
import { pool, parseJson, type Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError } from '../errors';
import type { RequestContext } from '../http/context';

export interface Change {
  entity: string;
  id: string;
  op?: 'upsert' | 'delete';
  /** Partition key used to route the change to devices (null = everyone). */
  scope?: string | null;
  data: Record<string, unknown>;
}

export type CommandHandler = (conn: Conn, data: unknown, ctx: RequestContext) => Promise<Change[]>;
export type CommandRegistry = Record<string, CommandHandler>;

/** Append row snapshots to the change log so other devices can pull them. */
export async function emit(conn: Conn, changes: Change[]): Promise<void> {
  for (const c of changes) {
    await conn.query(
      'INSERT INTO sync_change_log (entity, entity_id, op, scope, payload) VALUES (?, ?, ?, ?, ?)',
      [c.entity, c.id, c.op ?? 'upsert', c.scope ?? null, JSON.stringify(c.data)],
    );
  }
}

async function record(
  conn: Conn,
  m: Mutation,
  ctx: RequestContext,
  result: MutationResult,
): Promise<MutationResult> {
  await conn.query(
    `INSERT INTO sync_mutations (mutation_id, device_id, actor_id, entity, op, status, result, client_created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.mutationId, ctx.deviceId, ctx.actorId, m.entity, m.op, result.status, JSON.stringify(result), m.createdAt.slice(0, 23).replace('T', ' ')],
  );
  return result;
}

async function priorResult(conn: Conn, mutationId: string): Promise<MutationResult | null> {
  const rows = await conn.query('SELECT result FROM sync_mutations WHERE mutation_id = ?', [mutationId]);
  return rows.length ? parseJson<MutationResult>(rows[0].result) : null;
}

async function applyOne(registry: CommandRegistry, m: Mutation, ctx: RequestContext): Promise<MutationResult> {
  const conn = await pool.getConnection();
  try {
    const prior = await priorResult(conn, m.mutationId);
    if (prior) return prior; // idempotent replay

    const handler = registry[`${m.entity}.${m.op}`];
    if (!handler) {
      return await record(conn, m, ctx, {
        mutationId: m.mutationId,
        status: 'rejected',
        error: `Unknown command ${m.entity}.${m.op}`,
      });
    }

    await conn.beginTransaction();
    try {
      const changes = await handler(conn, m.data, ctx);
      await emit(conn, changes);
      const result = await record(conn, m, ctx, { mutationId: m.mutationId, status: 'applied' });
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
        const replay = await priorResult(conn, m.mutationId);
        if (replay) return replay;
      }
      let result: MutationResult;
      if (err instanceof ConflictError) {
        result = { mutationId: m.mutationId, status: 'conflict', error: err.message, server: err.serverState };
      } else if (err instanceof DomainError || err instanceof NotFoundError) {
        result = { mutationId: m.mutationId, status: 'rejected', error: err.message };
      } else if (err instanceof ZodError) {
        result = {
          mutationId: m.mutationId,
          status: 'rejected',
          error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        };
      } else if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
        // A unique key was hit by a *different* command (e.g. the same document captured twice).
        result = { mutationId: m.mutationId, status: 'rejected', error: 'Duplicate: this record already exists on the server' };
      } else {
        throw err; // infrastructure error: client keeps the mutation and retries
      }
      return await record(conn, m, ctx, result);
    }
  } finally {
    conn.release();
  }
}

/** Apply mutations strictly in client order; stop at the first infrastructure failure. */
export async function push(registry: CommandRegistry, mutations: Mutation[], ctx: RequestContext): Promise<MutationResult[]> {
  const results: MutationResult[] = [];
  for (const m of mutations) results.push(await applyOne(registry, m, ctx));
  return results;
}

export async function pull(since: number, ctx: RequestContext, limit = 500): Promise<PullResponse> {
  const params: unknown[] = [since];
  let scopeFilter = 'scope IS NULL';
  if (ctx.scopes.length) {
    scopeFilter = '(scope IS NULL OR scope IN (?))';
    params.push(ctx.scopes);
  }
  params.push(limit + 1);
  const rows: Array<{ seq: number; entity: string; entity_id: string; op: 'upsert' | 'delete'; payload: unknown }> =
    await pool.query(
      `SELECT seq, entity, entity_id, op, payload FROM sync_change_log
       WHERE seq > ? AND ${scopeFilter} ORDER BY seq LIMIT ?`,
      params,
    );
  const page = rows.slice(0, limit);
  const changes: ChangeRecord[] = page.map((r) => ({
    seq: r.seq,
    entity: r.entity,
    id: r.entity_id,
    op: r.op,
    data: parseJson<Record<string, unknown>>(r.payload),
  }));
  return { changes, cursor: page.at(-1)?.seq ?? since, hasMore: rows.length > limit };
}
