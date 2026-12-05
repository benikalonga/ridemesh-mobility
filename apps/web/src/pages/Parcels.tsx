import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { PARCEL_FLOW, nextParcelStatus, parcelFee, type ParcelAcceptInput } from '@ridemesh/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, type Parcel } from '../db/local';
import { today, useRoute } from '../hooks/useRoute';
import { syncManager } from '../sync/manager';

const randomCode = () => String(crypto.getRandomValues(new Uint16Array(1))[0]! % 10_000).padStart(4, '0');

export function Parcels() {
  const { code, route, fmt, stopName, hasRole } = useRoute();
  const parcels = useLiveQuery(() => db.parcels.where('routeCode').equals(code).reverse().sortBy('acceptedOn'), [code], []);
  const boarding = useLiveQuery(() => db.departures.where('[routeCode+serviceDate]').equals([code, today()]).filter((d) => d.status === 'BOARDING').toArray(), [code], []);
  const [fromSeq, setFrom] = useState(1);
  const [toSeq, setTo] = useState(2);
  const [grams, setGrams] = useState(1000);
  const [pay, setPay] = useState<'CASH' | 'MOBILE_MONEY'>('CASH');
  const [issued, setIssued] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('OPEN');

  if (!route) return <Card><Empty>Route not downloaded yet.</Empty></Card>;
  const to = Math.max(toSeq, fromSeq + 1);
  const zones = Math.abs((route.stops.find((s) => s.seq === to)?.zone ?? 0) - (route.stops.find((s) => s.seq === fromSeq)?.zone ?? 0));
  let fee = 0;
  try { fee = parcelFee(route.parcelBands, grams, zones); } catch { fee = 0; }

  const accept = async (e: FormEvent) => {
    e.preventDefault();
    const input: ParcelAcceptInput = { id: crypto.randomUUID(), routeCode: code, fromSeq, toSeq: to, grams, pay, collectCode: randomCode(), acceptedOn: today() };
    await db.transaction('rw', db.parcels, db.outbox, async () => {
      await db.parcels.put({ ...input, fee, status: 'ACCEPTED', departureId: null, _pending: 1 });
      await syncManager.enqueue('parcel', 'accept', input, { table: 'parcels', id: input.id });
    });
    setIssued(input.collectCode);
  };

  const advance = async (p: Parcel, extra: { departureId?: string; collectCode?: string } = {}) => {
    const next = nextParcelStatus(p.status);
    if (!next) return;
    await db.transaction('rw', db.parcels, db.outbox, async () => {
      await db.parcels.update(p.id, { status: next, departureId: extra.departureId ?? p.departureId, _pending: 1 });
      await syncManager.enqueue('parcel', 'advance', { id: p.id, from: p.status, on: today(), ...extra });
    });
  };

  const list = parcels.filter((p) => (filter === 'OPEN' ? p.status !== 'COLLECTED' && p.status !== 'RETURNED' : p.status === filter));
  return (
    <>
      {hasRole('STOP_AGENT') && (
        <Card title="Accept a parcel">
          {issued && <div className="issued"><span>Collection code</span><strong className="mono">{issued}</strong><small>Give it to the sender only. The receiver needs it to collect.</small></div>}
          <form className="form" onSubmit={accept}>
            <div className="grid">
              <Field label="From"><select value={fromSeq} onChange={(e) => setFrom(Number(e.target.value))}>{route.stops.slice(0, -1).map((s) => <option key={s.seq} value={s.seq}>{s.code}</option>)}</select></Field>
              <Field label="To"><select value={to} onChange={(e) => setTo(Number(e.target.value))}>{route.stops.filter((s) => s.seq > fromSeq).map((s) => <option key={s.seq} value={s.seq}>{s.code}</option>)}</select></Field>
              <Field label="Weight (g)"><input type="number" min={1} max={30000} value={grams} onChange={(e) => setGrams(Number(e.target.value))} /></Field>
            </div>
            <div className="seg">{(['CASH', 'MOBILE_MONEY'] as const).map((p) => <button type="button" key={p} className={pay === p ? 'on' : ''} onClick={() => setPay(p)}>{p.replace('_', ' ').toLowerCase()}</button>)}</div>
            <button className="primary" disabled={!fee}>Accept · {fmt(fee)}</button>
          </form>
        </Card>
      )}
      <Card title="Parcels" actions={
        <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 'auto' }}>
          <option value="OPEN">open</option>{PARCEL_FLOW.map((s) => <option key={s}>{s}</option>)}
        </select>
      }>
        {list.length === 0 && <Empty>No parcels.</Empty>}
        <ul className="list">
          {list.map((p) => <ParcelRow key={p.id} p={p} stopName={stopName} boarding={boarding.map((d) => ({ id: d.id, label: `${d.departTime} ${d.vehicleCode}` }))} onAdvance={advance} canCrew={hasRole('CREW')} canAgent={hasRole('STOP_AGENT')} />)}
        </ul>
      </Card>
    </>
  );
}

function ParcelRow({ p, stopName, boarding, onAdvance, canCrew, canAgent }: {
  p: Parcel; stopName: (n: number) => string; boarding: Array<{ id: string; label: string }>;
  onAdvance: (p: Parcel, extra?: { departureId?: string; collectCode?: string }) => Promise<void>; canCrew: boolean; canAgent: boolean;
}) {
  const [dep, setDep] = useState('');
  const [code, setCode] = useState('');
  return (
    <li>
      <div style={{ flex: 1 }}>
        <strong>{stopName(p.fromSeq)} → {stopName(p.toSeq)}</strong> <span className="muted">{(p.grams / 1000).toFixed(1)} kg · {p.acceptedOn}</span> <PendingTag pending={p._pending} />
        <div className="chain">{PARCEL_FLOW.map((s) => <span key={s} className={PARCEL_FLOW.indexOf(s) <= PARCEL_FLOW.indexOf(p.status as (typeof PARCEL_FLOW)[number]) ? 'done' : ''}>{s.toLowerCase()}</span>)}</div>
      </div>
      {p.status === 'ACCEPTED' && canCrew && (
        <div className="row">
          <select value={dep} onChange={(e) => setDep(e.target.value)} style={{ width: 'auto' }}><option value="">departure…</option>{boarding.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>
          <button disabled={!dep} onClick={() => void onAdvance(p, { departureId: dep })}>Load</button>
        </div>
      )}
      {p.status === 'LOADED' && canCrew && <button onClick={() => void onAdvance(p)}>Unload</button>}
      {p.status === 'UNLOADED' && canAgent && (
        <div className="row">
          <input className="mono" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="code" style={{ width: '6rem' }} inputMode="numeric" />
          <button disabled={code.length !== 4} onClick={() => void onAdvance(p, { collectCode: code })}>Hand over</button>
        </div>
      )}
    </li>
  );
}
