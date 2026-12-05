import { useEffect, useState } from 'react';

const KEYS = { device: 'device_id', actor: 'actor_id', roles: 'actor_roles', scope: 'sync_scope' } as const;

function read(key: string, fallback = ''): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function deviceId(): string {
  let id = read(KEYS.device);
  if (!id) {
    id = 'DEV_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();
    try {
      localStorage.setItem(KEYS.device, id);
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
  return { actorId: read(KEYS.actor, 'OPERATOR_001'), roles: read(KEYS.roles, 'STOP_AGENT,CREW,DISPATCHER'), scope: read(KEYS.scope, 'ROUTE_01') };
}

export function saveSession(s: Session): void {
  localStorage.setItem(KEYS.actor, s.actorId);
  localStorage.setItem(KEYS.roles, s.roles);
  localStorage.setItem(KEYS.scope, s.scope);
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
