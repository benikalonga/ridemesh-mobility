import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { legLoad, type DepartureInput } from '@ridemesh/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, holdsOf } from '../db/local';
import { today, useRoute } from '../hooks/useRoute';
import { syncManager } from '../sync/manager';

export function Departures() {
  const { code, route, hasRole } = useRoute();
  const [date, setDate] = useState(today());
  const departures = useLiveQuery(() => db.departures.where('[routeCode+serviceDate]').equals([code, date]).sortBy('departTime'), [code, date], []);
  const bookings = useLiveQuery(() => db.bookings.where('departureId').anyOf(departures.map((d) => d.id)).toArray(), [departures], []);
  const [time, setTime] = useState('09:00');
  const [vehicle, setVehicle] = useState('VEHICLE_01');
  const [capacity, setCapacity] = useState(14);

  const schedule = async (e: FormEvent) => {
    e.preventDefault();
    const input: DepartureInput = { id: crypto.randomUUID(), routeCode: code, serviceDate: date, departTime: time, capacity, vehicleCode: vehicle.toUpperCase() };
    await db.transaction('rw', db.departures, db.outbox, async () => {
      await db.departures.put({ ...input, status: 'SCHEDULED', _pending: 1 });
      await syncManager.enqueue('departure', 'schedule', input, { table: 'departures', id: input.id });
    });
  };

  if (!route) return <Card><Empty>Route {code} is not on this device yet. Connect once to download it.</Empty></Card>;
  const stopCount = route.stops.length;
  return (
    <>
      <div className="row between">
        <h2 className="title">{route.stops[0]?.code} → {route.stops.at(-1)?.code}</h2>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 'auto' }} />
      </div>
      {departures.length === 0 && <Card><Empty>No departures on {date}.</Empty></Card>}
      {departures.map((d) => {
        const load = legLoad(holdsOf(bookings.filter((b) => b.departureId === d.id)), stopCount);
        const peak = Math.max(0, ...load);
        return (
          <Link key={d.id} to={`/trip/${d.id}`} className="ticket">
            <div className="time">{d.departTime}</div>
            <div className="stub">
              <div className="row between"><strong>{d.vehicleCode}</strong><span className={`status st-${d.status}`}>{d.status}</span></div>
              <div className="legs" title="Riders per leg">
                {load.map((n, i) => <i key={i} style={{ height: `${Math.max(8, (n / d.capacity) * 100)}%` }} className={n >= d.capacity ? 'full' : ''} />)}
              </div>
              <span className="muted">{d.capacity - peak} of {d.capacity} seats free at the busiest leg <PendingTag pending={d._pending} /></span>
            </div>
          </Link>
        );
      })}
      {hasRole('DISPATCHER') && (
        <Card title="Schedule a departure">
          <form className="form" onSubmit={schedule}>
            <div className="grid">
              <Field label="Time"><input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></Field>
              <Field label="Vehicle code"><input value={vehicle} onChange={(e) => setVehicle(e.target.value)} pattern="[A-Za-z0-9_-]{1,32}" required /></Field>
              <Field label="Seats"><input type="number" min={4} max={80} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} /></Field>
            </div>
            <button className="primary">Schedule</button>
          </form>
        </Card>
      )}
    </>
  );
}
