import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { DEPARTURE_FLOW, INCIDENT_KINDS, fareBetween, seatsFree, ticketCode, type BookingInput } from '@ridemesh/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, holdsOf, type Booking } from '../db/local';
import { today, useRoute } from '../hooks/useRoute';
import { syncManager } from '../sync/manager';

export function Trip() {
  const { id = '' } = useParams();
  const { route, fmt, stopName, hasRole, actorId } = useRoute();
  const dep = useLiveQuery(() => db.departures.get(id), [id]);
  const bookings = useLiveQuery(() => db.bookings.where('departureId').equals(id).toArray(), [id], []);
  const parcels = useLiveQuery(() => (dep ? db.parcels.where('routeCode').equals(dep.routeCode).toArray() : []), [dep?.routeCode], []);
  const [atSeq, setAtSeq] = useState(1);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');

  if (!dep || !route) return <Card><Empty>Departure not on this device.</Empty></Card>;
  const crew = hasRole('CREW');
  const running = dep.status === 'BOARDING' || dep.status === 'DEPARTED';
  const nextStatus = DEPARTURE_FLOW[DEPARTURE_FLOW.indexOf(dep.status as (typeof DEPARTURE_FLOW)[number]) + 1];

  const move = async (to: string) => {
    await db.transaction('rw', db.departures, db.outbox, async () => {
      await db.departures.update(dep.id, { status: to as typeof dep.status, _pending: 1 });
      await syncManager.enqueue('departure', 'move', { id: dep.id, from: dep.status, to });
    });
  };

  const board = async (e: FormEvent) => {
    e.preventDefault();
    const t = code.trim().toUpperCase();
    const b = bookings.find((x) => x.ticketCode === t);
    if (!b) return setMsg(`${t}: not on this departure's list (it may sync later — the server will check).`);
    if (b.status !== 'BOOKED') return setMsg(`${t}: already ${b.status.toLowerCase()}.`);
    if (b.fromSeq !== atSeq) return setMsg(`${t}: boards at ${stopName(b.fromSeq)}.`);
    await db.transaction('rw', db.bookings, db.outbox, async () => {
      await db.bookings.update(b.id, { status: 'BOARDED', _pending: 1 });
      await syncManager.enqueue('booking', 'board', { departureId: dep.id, ticketCode: t, atSeq });
    });
    setMsg(`${t}: boarded ✓ ${b.seats} seat(s) to ${stopName(b.toSeq)}`);
    setCode('');
  };

  const group = (pred: (b: Booking) => boolean) => bookings.filter((b) => b.status !== 'CANCELLED' && pred(b));
  const waiting = group((b) => b.fromSeq === atSeq && b.status === 'BOOKED');
  const alighting = group((b) => b.toSeq === atSeq && b.status === 'BOARDED');
  const onBoard = group((b) => b.status === 'BOARDED' && b.fromSeq <= atSeq && b.toSeq > atSeq);
  const loaded = parcels.filter((p) => p.departureId === dep.id && p.status === 'LOADED');

  return (
    <>
      <Card title={`${dep.departTime} · ${dep.vehicleCode}`} actions={<span className={`status st-${dep.status}`}>{dep.status}</span>}>
        <div className="row">
          {crew && nextStatus && <button className="primary" onClick={() => void move(nextStatus)}>Mark {nextStatus.toLowerCase()}</button>}
          {hasRole('DISPATCHER') && (dep.status === 'SCHEDULED' || dep.status === 'BOARDING') && <button className="danger" onClick={() => void move('CANCELLED')}>Cancel</button>}
        </div>
        <div className="stops">
          {route.stops.map((s) => (
            <button key={s.seq} className={s.seq === atSeq ? 'on' : ''} onClick={() => setAtSeq(s.seq)}>{s.code}<small>z{s.zone}</small></button>
          ))}
        </div>
      </Card>

      {crew && running && (
        <Card title={`Door check · ${stopName(atSeq)}`}>
          <form className="row" onSubmit={board}>
            <input className="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} placeholder="TICKET" autoCapitalize="characters" />
            <button className="primary">Board</button>
          </form>
          {msg && <p className="muted">{msg}</p>}
        </Card>
      )}

      <Card title="Manifest at this stop">
        <h3 className="sub">Waiting here ({waiting.reduce((s, b) => s + b.seats, 0)})</h3>
        <TicketList list={waiting} stopName={stopName} />
        <h3 className="sub">Getting off here ({alighting.reduce((s, b) => s + b.seats, 0)})</h3>
        <TicketList list={alighting} stopName={stopName} />
        <h3 className="sub">Riding through ({onBoard.reduce((s, b) => s + b.seats, 0)})</h3>
        <TicketList list={onBoard} stopName={stopName} />
        {loaded.length > 0 && <p className="muted">{loaded.length} parcel(s) on board · {loaded.filter((p) => p.toSeq === atSeq).length} to unload here</p>}
      </Card>

      {crew && running && <OnBoardSale departureId={dep.id} capacity={dep.capacity} atSeq={atSeq} bookings={bookings} />}
      {crew && <IncidentForm departureId={dep.id} atSeq={atSeq} />}
      <p className="muted">Signed in as {actorId} · fares in {route.currency} · {fmt(route.fares[0] ?? 0)} within one zone</p>
    </>
  );
}

function TicketList({ list, stopName }: { list: Booking[]; stopName: (n: number) => string }) {
  if (!list.length) return <Empty>None</Empty>;
  return (
    <ul className="list">
      {list.map((b) => (
        <li key={b.id}><span className="mono">{b.ticketCode}</span><span className="muted">{stopName(b.fromSeq)} → {stopName(b.toSeq)} · {b.seats}× · {b.pay.toLowerCase()} <PendingTag pending={b._pending} /></span></li>
      ))}
    </ul>
  );
}

function OnBoardSale({ departureId, capacity, atSeq, bookings }: { departureId: string; capacity: number; atSeq: number; bookings: Booking[] }) {
  const { route, fmt, stopName, actorId } = useRoute();
  const [toSeq, setTo] = useState(atSeq + 1);
  const [seats, setSeats] = useState(1);
  const [pay, setPay] = useState<'CASH' | 'MOBILE_MONEY'>('CASH');
  if (!route) return null;
  const last = route.stops.length;
  const dest = Math.min(Math.max(toSeq, atSeq + 1), last);
  if (atSeq >= last) return null;
  const free = seatsFree(capacity, holdsOf(bookings), last, atSeq, dest);
  const fare = fareBetween(route.stops, route.fares, atSeq, dest) * seats;

  const sell = async (e: FormEvent) => {
    e.preventDefault();
    const input: BookingInput = { id: crypto.randomUUID(), departureId, fromSeq: atSeq, toSeq: dest, seats, pay, passCode: null, channel: 'ON_BOARD' };
    await db.transaction('rw', db.bookings, db.outbox, async () => {
      await db.bookings.put({ ...input, routeCode: route.code, ticketCode: ticketCode(input.id), fare, status: 'BOARDED', soldBy: actorId, soldOn: today(), _pending: 1 });
      await syncManager.enqueue('booking', 'create', input, { table: 'bookings', id: input.id });
    });
  };

  return (
    <Card title="Walk-up fare">
      <form className="form" onSubmit={sell}>
        <div className="grid">
          <Field label="To">
            <select value={dest} onChange={(e) => setTo(Number(e.target.value))}>
              {route.stops.filter((s) => s.seq > atSeq).map((s) => <option key={s.seq} value={s.seq}>{s.code}</option>)}
            </select>
          </Field>
          <Field label="Seats"><input type="number" min={1} max={6} value={seats} onChange={(e) => setSeats(Number(e.target.value))} /></Field>
        </div>
        <div className="seg">
          {(['CASH', 'MOBILE_MONEY'] as const).map((p) => <button type="button" key={p} className={pay === p ? 'on' : ''} onClick={() => setPay(p)}>{p.replace('_', ' ').toLowerCase()}</button>)}
        </div>
        <button className="primary" disabled={free < seats}>{free < seats ? `Only ${free} free` : `Collect ${fmt(fare)} · ${stopName(atSeq)} → ${stopName(dest)}`}</button>
      </form>
    </Card>
  );
}

function IncidentForm({ departureId, atSeq }: { departureId: string; atSeq: number }) {
  const incidents = useLiveQuery(() => db.incidents.where('departureId').equals(departureId).toArray(), [departureId], []);
  const [kind, setKind] = useState<(typeof INCIDENT_KINDS)[number]>('DELAY');
  const [delay, setDelay] = useState(10);
  const report = async (e: FormEvent) => {
    e.preventDefault();
    const input = { id: crypto.randomUUID(), departureId, kind, delayMinutes: delay, atSeq, reportedAt: new Date().toISOString() };
    await db.transaction('rw', db.incidents, db.outbox, async () => {
      await db.incidents.put({ ...input, _pending: 1 });
      await syncManager.enqueue('incident', 'report', input, { table: 'incidents', id: input.id });
    });
  };
  return (
    <Card title="Report an incident">
      <form className="row" onSubmit={report}>
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} style={{ flex: 2 }}>{INCIDENT_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
        <input type="number" min={0} max={600} value={delay} onChange={(e) => setDelay(Number(e.target.value))} style={{ flex: 1 }} aria-label="Delay minutes" />
        <button>Report</button>
      </form>
      <ul className="list">{incidents.map((i) => <li key={i.id}><span>{i.kind}</span><span className="muted">+{i.delayMinutes} min · stop {i.atSeq}</span></li>)}</ul>
    </Card>
  );
}
