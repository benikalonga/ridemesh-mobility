import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useSyncState } from '../hooks/useSyncState';
import { syncManager } from '../sync/manager';

export interface NavItem {
  to: string;
  label: string;
}

const STATE_LABEL = { idle: 'LIVE', syncing: 'SYNC', offline: 'OFFLINE', error: 'ERROR' } as const;

/** Dark cockpit layout: brand bar with a status lamp, scrolling tab strip under it. */
export function Layout({ title, route, nav, children }: { title: string; route: string; nav: NavItem[]; children: ReactNode }) {
  const { state, pending, issues } = useSyncState();
  return (
    <div className="shell">
      <header className="bar">
        <div className="brand">
          <span className="logo">{title}</span>
          <span className="route">{route}</span>
        </div>
        <button className={`lamp lamp-${state}`} onClick={() => syncManager.kick()} title="Sync now">
          {STATE_LABEL[state]}
          {pending > 0 && <b>{pending}</b>}
          {issues > 0 && <b className="bad">{issues}!</b>}
        </button>
      </header>
      <nav className="strip">
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'}>
            {n.label}
          </NavLink>
        ))}
      </nav>
      <main className="content">{children}</main>
    </div>
  );
}
