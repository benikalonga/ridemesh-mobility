import { useLiveQuery } from 'dexie-react-hooks';
import { formatMinor } from '@ridemesh/shared';
import { db } from '../db/local';
import { useScope } from './useScope';

export const today = () => new Date().toISOString().slice(0, 10);

export function useRoute() {
  const scope = useScope();
  const route = useLiveQuery(() => db.routes.get(scope.code), [scope.code]);
  const fmt = (n: number) => formatMinor(n, route?.currency ?? 'CDF');
  const stopName = (seq: number) => route?.stops.find((s) => s.seq === seq)?.code ?? `#${seq}`;
  return { ...scope, route, fmt, stopName };
}
