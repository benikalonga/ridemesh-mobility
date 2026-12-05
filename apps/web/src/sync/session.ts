import { useEffect, useState } from 'react';

const SLOT = { device: 'device_id', actor: 'actor_id', roles: 'actor_roles', scope: 'sync_scope' } as const;

function read(name: string, fallback = ''): string {
  try {
    return localStorage.getItem(name) ?? fallback;
  } catch {
    return fallback;
  }
}

export function deviceId(): string {
  let id = read(SLOT.device);
  if (!id) {
    id = 'DEV_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();
    try {
      localStorage.setItem(SLOT.device, id);
    } catch {
      /* private mode: id lives for this tab only */
    }
  }
  return id;
}

export interface Session {
  actorId: string;
  roles: string;
  scope: string;
}

export function getSession(): Session {
  return { actorId: read(SLOT.actor, 'OPERATOR_001'), roles: read(SLOT.roles, 'STOP_AGENT,CREW,DISPATCHER'), scope: read(SLOT.scope, 'ROUTE_01') };
}

export function saveSession(s: Session): void {
  localStorage.setItem(SLOT.actor, s.actorId);
  localStorage.setItem(SLOT.roles, s.roles);
  localStorage.setItem(SLOT.scope, s.scope);
  window.dispatchEvent(new Event('session-changed'));
}

export function useSession(): Session {
  const [s, setS] = useState(getSession);
  useEffect(() => {
    const on = () => setS(getSession());
    window.addEventListener('session-changed', on);
    return () => window.removeEventListener('session-changed', on);
  }, []);
  return s;
}

export function authHeaders(): Record<string, string> {
  const s = getSession();
  return {
    'X-Device-Id': deviceId(),
    'X-Actor-Id': s.actorId,
    'X-Actor-Roles': s.roles,
    'X-Sync-Scope': s.scope,
  };
}
