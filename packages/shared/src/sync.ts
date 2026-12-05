import { z } from 'zod';

/**
 * Offline-first sync contract shared by the web client and the API.
 *
 * Clients never write rows directly. They enqueue *commands* (entity + op + data)
 * in a local outbox with a client-generated mutationId. The server applies each
 * command exactly once (idempotent on mutationId), validates it against the
 * authoritative state, and appends the resulting row snapshots to a change log
 * that clients pull incrementally by sequence number.
 */
export const mutationSchema = z.object({
  mutationId: z.string().uuid(),
  entity: z.string().min(1).max(64),
  op: z.string().min(1).max(64),
  data: z.unknown(),
  createdAt: z.string().datetime(),
});
export type Mutation = z.infer<typeof mutationSchema>;

export const pushRequestSchema = z.object({
  mutations: z.array(mutationSchema).min(1).max(200),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

export type MutationStatus = 'applied' | 'rejected' | 'conflict';

export interface MutationResult {
  mutationId: string;
  status: MutationStatus;
  error?: string;
  server?: unknown;
}

export interface ChangeRecord {
  seq: number;
  entity: string;
  id: string;
  op: 'upsert' | 'delete';
  data: Record<string, unknown>;
}

export interface PullResponse {
  changes: ChangeRecord[];
  cursor: number;
  hasMore: boolean;
}

export const idSchema = z.string().uuid();
export const codeSchema = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/, 'Use UPPER_CASE codes (A-Z, 0-9, _ and -)');
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
