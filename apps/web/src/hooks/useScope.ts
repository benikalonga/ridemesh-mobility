import { useSession } from '../sync/session';

/** The data partition (first code of the sync scope) and the operator's roles. */
export function useScope() {
  const { scope, actorId, roles } = useSession();
  const roleList = roles.split(',').map((r) => r.trim()).filter(Boolean);
  return {
    code: scope.split(',')[0] || 'ROUTE_01',
    actorId,
    roles: roleList,
    hasRole: (...wanted: string[]) => wanted.some((r) => roleList.includes(r)),
  };
}
