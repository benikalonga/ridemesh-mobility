import type { MutationResult, PullResponse } from '@ridemesh/shared';
import { db, ENTITY_TABLES } from '../db/local';
import type { OutboxEntry } from '../db/base';
import { authHeaders } from './session';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';
type Listener = (state: SyncState) => void;

const BATCH = 50;
const BASE_INTERVAL = 15_000;
const MAX_BACKOFF = 5 * 60_000;

class SyncManager {
  private state: SyncState = navigator.onLine ? 'idle' : 'offline';
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private failures = 0;
  lastSyncedAt: string | null = null;

  start(): void {
    window.addEventListener('online', () => this.kick());
    window.addEventListener('offline', () => this.set('offline'));
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.kick());
    window.addEventListener('session-changed', () => void this.resetCursor().then(() => this.kick()));
    this.kick();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  /**
   * Queue a command. Callers apply their optimistic local write in the same
   * Dexie transaction so UI and outbox never disagree.
   */
  async enqueue(entity: string, op: string, data: unknown, optimistic?: OutboxEntry['optimistic']): Promise<string> {
    const mutationId = crypto.randomUUID();
    await db.outbox.add({ mutationId, entity, op, data, createdAt: new Date().toISOString(), status: 'pending', attempts: 0, optimistic });
    this.kick();
    return mutationId;
  }

  async discard(mutationId: string): Promise<void> {
    await db.transaction('rw', db.tables, async () => {
      const entry = await db.outbox.get(mutationId);
      if (entry?.optimistic) await db.table(entry.optimistic.table).delete(entry.optimistic.id);
      await db.outbox.delete(mutationId);
    });
  }

  async retry(mutationId: string): Promise<void> {
    await db.outbox.update(mutationId, { status: 'pending', error: undefined });
    this.kick();
  }

  kick(delay = 0): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  private set(state: SyncState): void {
    this.state = state;
    this.listeners.forEach((fn) => fn(state));
  }

  private async run(): Promise<void> {
    if (this.running) return;
    if (!navigator.onLine) {
      this.set('offline');
      return;
    }
    this.running = true;
    this.set('syncing');
    try {
      await this.pushAll();
      await this.pullAll();
      this.failures = 0;
      this.lastSyncedAt = new Date().toISOString();
      this.set('idle');
      this.kick(BASE_INTERVAL);
    } catch (err) {
      console.warn('sync failed', err);
      this.failures++;
      this.set(navigator.onLine ? 'error' : 'offline');
      this.kick(Math.min(MAX_BACKOFF, BASE_INTERVAL * 2 ** this.failures));
    } finally {
      this.running = false;
    }
  }

  private async pushAll(): Promise<void> {
    for (;;) {
      const batch = await db.outbox.where('status').equals('pending').sortBy('createdAt');
      if (!batch.length) return;
      const slice = batch.slice(0, BATCH);
      const res = await fetch('/api/sync/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          mutations: slice.map(({ mutationId, entity, op, data, createdAt }) => ({ mutationId, entity, op, data, createdAt })),
        }),
      });
      if (!res.ok) throw new Error(`push failed: ${res.status}`);
      const { results } = (await res.json()) as { results: MutationResult[] };
      await db.transaction('rw', db.outbox, async () => {
        for (const r of results) {
          if (r.status === 'applied') await db.outbox.delete(r.mutationId);
          else await db.outbox.update(r.mutationId, { status: r.status, error: r.error, attempts: 1 });
        }
      });
      if (results.length < slice.length) return;
    }
  }

  private async pullAll(): Promise<void> {
    let since = Number((await db.meta.get('cursor'))?.value ?? 0);
    for (;;) {
      const res = await fetch(`/api/sync/pull?since=${since}`, { headers: authHeaders() });
      if (!res.ok) throw new Error(`pull failed: ${res.status}`);
      const page = (await res.json()) as PullResponse;
      await db.transaction('rw', db.tables, async () => {
        for (const c of page.changes) {
          const table = ENTITY_TABLES[c.entity];
          if (!table) continue;
          if (c.op === 'delete') await db.table(table).delete(c.id);
          else await db.table(table).put(c.data);
        }
        await db.meta.put({ key: 'cursor', value: String(page.cursor) });
      });
      since = page.cursor;
      if (!page.hasMore) return;
    }
  }

  /** Scope changes mean a different data partition: re-pull from scratch. */
  private async resetCursor(): Promise<void> {
    await db.meta.put({ key: 'cursor', value: '0' });
  }
}

export const syncManager = new SyncManager();
