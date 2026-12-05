import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db } from '../db/local';
import { syncManager, type SyncState } from '../sync/manager';

export function useSyncState() {
  const [state, setState] = useState<SyncState>('idle');
  useEffect(() => syncManager.subscribe(setState), []);
  const pending = useLiveQuery(() => db.outbox.where('status').equals('pending').count(), [], 0);
  const issues = useLiveQuery(() => db.outbox.where('status').anyOf('rejected', 'conflict').count(), [], 0);
  return { state, pending, issues };
}
