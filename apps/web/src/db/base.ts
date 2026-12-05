import Dexie, { type Table } from 'dexie';

export interface OutboxEntry {
  mutationId: string;
  entity: string;
  op: string;
  data: unknown;
  createdAt: string;
  status: 'pending' | 'rejected' | 'conflict';
  attempts: number;
  error?: string;
  /** Local optimistic row to remove if the server rejects the command. */
  optimistic?: { table: string; id: string };
}

export interface MetaEntry {
  key: string;
  value: string;
}

/** Local rows written before the server confirmed them carry this flag. */
export interface Pending {
  _pending?: 1;
}

export const BASE_STORES = {
  outbox: 'mutationId, status, createdAt',
  meta: 'key',
};

export class BaseDb extends Dexie {
  declare outbox: Table<OutboxEntry, string>;
  declare meta: Table<MetaEntry, string>;
}
