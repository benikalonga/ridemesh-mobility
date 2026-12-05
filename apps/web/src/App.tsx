import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { useRoute } from './hooks/useRoute';
import { CashUp } from './pages/CashUp';
import { Departures } from './pages/Departures';
import { Parcels } from './pages/Parcels';
import { Passes } from './pages/Passes';
import { Sell } from './pages/Sell';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';
import { Trip } from './pages/Trip';

const NAV: NavItem[] = [
  { to: '/', label: 'Departures' },
  { to: '/sell', label: 'Sell' },
  { to: '/parcels', label: 'Parcels' },
  { to: '/passes', label: 'Passes' },
  { to: '/cash', label: 'Cash-up' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Device' },
];

export function App() {
  const { code } = useRoute();
  return (
    <Layout title="RIDEMESH" route={code} nav={NAV}>
      <Routes>
        <Route path="/" element={<Departures />} />
        <Route path="/trip/:id" element={<Trip />} />
        <Route path="/sell" element={<Sell />} />
        <Route path="/parcels" element={<Parcels />} />
        <Route path="/passes" element={<Passes />} />
        <Route path="/cash" element={<CashUp />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
