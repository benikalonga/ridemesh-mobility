import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { PAY_METHODS, fareBetween, seatsFree, ticketCode, type BookingInput, type PayMethod } from '@ridemesh/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, holdsOf } from '../db/local';
import { today, useRoute } from '../hooks/useRoute';
import { syncManager } from '../sync/manager';

/** Stop agents sell tickets for departures that have not left yet. */
export function Sell() {
  const { code, route, fmt, stopName, actorId, hasRole } = useRoute();
  const departures = useLiveQuery(() => db.departures.where('[routeCode+serviceDate]').equals([code, today()]).sortBy('departTime'), [code], []);
  const open = departures.filter((d) => d.status === 'SCHEDULED' || d.status === 'BOARDING');
  const [depId, setDep] = useState('');
  const dep = open.find((d) => d.id === depId) ?? open[0];
  const bookings = useLiveQuery(() => (dep ? db.bookings.where('departureId').equals(dep.id).toArray() : []), [dep?.id], []);
  const mine = useLiveQuery(() => db.bookings.where('[soldBy+soldOn]').equals([actorId, today()]).reverse().toArray(), [actorId], []);
  const [fromSeq, setFrom] = useState(1);
  const [toSeq, setTo] = useState(2);
  const [seats, setSeats] = useState(1);
  const [pay, setPay] = useState<PayMethod>('CASH');
  const [passCode, setPass] = useState('');
  const [last, setLast] = useState<string | null>(null);

  if (!hasRole('STOP_AGENT', 'DISPATCHER')) return <Card><Empty>Your roles do not include STOP_AGENT.</Empty></Card>;
  if (!route) return <Card><Empty>Route not downloaded yet.</Empty></Card>;
  if (!dep) return <Card><Empty>No departure open for sale today.</Empty></Card>;
  const n = route.stops.length;
  const to = Math.max(toSeq, fromSeq + 1);
  const free = seatsFree(dep.capacity, holdsOf(bookings), n, fromSeq, to);
  const count = pay === 'PASS' ? 1 : seats;
  const fare = pay === 'PASS' ? 0 : fareBetween(route.stops, route.fares, fromSeq, to) * count;

  const sell = async (e: FormEvent) => {
    e.preventDefault();
    const input: BookingInput = { id: crypto.randomUUID(), departureId: dep.id, fromSeq, toSeq: to, seats: count, pay, passCode: pay === 'PASS' ? passCode.toUpperCase() : null, channel: 'AGENT' };
    const code6 = ticketCode(input.id); // same derivation as the server, so the code is valid offline
    await db.transaction('rw', db.bookings, db.outbox, async () => {
      await db.bookings.put({ ...input, routeCode: route.code, ticketCode: code6, fare, status: 'BOOKED', soldBy: actorId, soldOn: today(), _pending: 1 });
      await syncManager.enqueue('booking', 'create', input, { table: 'bookings', id: input.id });
    });
    setLast(code6);
  };

  const cancel = async (id: string) => {
    await db.transaction('rw', db.bookings, db.outbox, async () => {
      await db.bookings.update(id, { status: 'CANCELLED', _pending: 1 });
      await syncManager.enqueue('booking', 'cancel', { id });
    });
  };

  return (
    <>
      {last && <div className="issued"><span>Ticket code</span><strong className="mono">{last}</strong><small>Read it to the rider. It works at the door even before sync.</small></div>}
      <Card title="Sell a ticket">
        <form className="form" onSubmit={sell}>
          <Field label="Departure">
            <select value={dep.id} onChange={(e) => setDep(e.target.value)}>{open.map((d) => <option key={d.id} value={d.id}>{d.departTime} · {d.vehicleCode} · {d.status.toLowerCase()}</option>)}</select>
          </Field>
          <div className="grid">
            <Field label="From"><select value={fromSeq} onChange={(e) => setFrom(Number(e.target.value))}>{route.stops.slice(0, -1).map((s) => <option key={s.seq} value={s.seq}>{s.code}</option>)}</select></Field>
            <Field label="To"><select value={to} onChange={(e) => setTo(Number(e.target.value))}>{route.stops.filter((s) => s.seq > fromSeq).map((s) => <option key={s.seq} value={s.seq}>{s.code}</option>)}</select></Field>
            {pay !== 'PASS' && <Field label="Seats"><input type="number" min={1} max={6} value={seats} onChange={(e) => setSeats(Number(e.target.value))} /></Field>}
          </div>
          <div className="seg">{PAY_METHODS.map((p) => <button type="button" key={p} className={pay === p ? 'on' : ''} onClick={() => setPay(p)}>{p.replace('_', ' ').toLowerCase()}</button>)}</div>
          {pay === 'PASS' && <Field label="Pass code"><input value={passCode} onChange={(e) => setPass(e.target.value.toUpperCase())} pattern="PASS_[A-Z0-9]{4,12}" placeholder="PASS_XXXXXX" required /></Field>}
          <p className="muted">{free} seat(s) free {stopName(fromSeq)} → {stopName(to)}</p>
          <button className="primary" disabled={free < count}>{free < count ? 'Not enough seats' : pay === 'PASS' ? 'Use 1 pass ride' : `Take ${fmt(fare)}`}</button>
        </form>
      </Card>
      <Card title="My tickets today">
        {mine.length === 0 && <Empty>Nothing sold yet.</Empty>}
        <ul className="list">
          {mine.map((b) => (
            <li key={b.id}>
              <span><span className="mono">{b.ticketCode}</span> <span className="muted">{stopName(b.fromSeq)} → {stopName(b.toSeq)} · {b.status.toLowerCase()}</span> <PendingTag pending={b._pending} /></span>
              {b.status === 'BOOKED' && b.channel === 'AGENT' && <button className="danger" onClick={() => void cancel(b.id)}>Cancel</button>}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
