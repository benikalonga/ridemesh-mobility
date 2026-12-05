import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type FormEvent } from 'react';
import { cashUp, toMinor } from '@ridemesh/shared';
import { Card, Empty, Field, PendingTag, Stat } from '../components/ui';
import { db } from '../db/local';
import { today, useRoute } from '../hooks/useRoute';
import { apiGet } from '../sync/api';
import { syncManager } from '../sync/manager';

interface Row { actor_id: string; expected: number; declared: number; variance: number; status: string; needs_review: number }

export function CashUp() {
  const { code, route, fmt, actorId, hasRole } = useRoute();
  const day = today();
  const sales = useLiveQuery(() => db.bookings.where('[soldBy+soldOn]').equals([actorId, day]).filter((b) => b.pay === 'CASH' && b.status !== 'CANCELLED').toArray(), [actorId, day], []);
  const done = useLiveQuery(() => db.cashUps.where('[actorId+serviceDate]').equals([actorId, day]).first(), [actorId, day]);
  const [declared, setDeclared] = useState('');
  const [team, setTeam] = useState<Row[]>([]);

  useEffect(() => {
    if (hasRole('DISPATCHER')) apiGet<{ rows: Row[] }>(`/reports/cashups?route=${code}&date=${day}`).then((r) => setTeam(r.rows)).catch(() => setTeam([]));
  }, [code, day, done?.id]);

  if (!route) return <Card><Empty>Route not downloaded yet.</Empty></Card>;
  // Ticket sales are known offline; pass and parcel cash is added by the server.
  const local = cashUp(sales.map((s) => s.fare), declared ? toMinor(declared, route.currency) : 0, route.cashTolerance);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input = { id: crypto.randomUUID(), routeCode: code, serviceDate: day, declared: toMinor(declared, route.currency) };
    await db.transaction('rw', db.cashUps, db.outbox, async () => {
      await db.cashUps.put({ ...input, actorId, _pending: 1 });
      await syncManager.enqueue('shift', 'cashUp', input, { table: 'cashUps', id: input.id });
    });
  };

  return (
    <>
      <Card title={`My cash-up · ${day}`}>
        {done ? (
          <div className="grid">
            <Stat label="Declared" value={fmt(done.declared)} />
            {done.expected !== undefined && <Stat label="Expected" value={fmt(done.expected)} />}
            {done.variance !== undefined && <Stat label="Variance" value={fmt(done.variance)} tone={done.needsReview ? 'danger' : 'ok'} />}
            <Stat label="Status" value={<>{done.status ?? 'waiting'} <PendingTag pending={done._pending} /></>} />
          </div>
        ) : (
          <form className="form" onSubmit={submit}>
            <p className="muted">{sales.length} cash ticket(s) on this device = {fmt(local.expected)}. Pass and parcel cash is added on sync.</p>
            <Field label="Cash counted"><input inputMode="decimal" value={declared} onChange={(e) => setDeclared(e.target.value)} required /></Field>
            <button className="primary">Submit cash-up</button>
          </form>
        )}
      </Card>
      {hasRole('DISPATCHER') && (
        <Card title="Team cash-ups">
          {team.length === 0 && <Empty>None yet (needs a connection).</Empty>}
          <table>
            <thead><tr><th>Crew</th><th className="num">Expected</th><th className="num">Declared</th><th className="num">Variance</th></tr></thead>
            <tbody>{team.map((r) => <tr key={r.actor_id}><td>{r.actor_id} {r.needs_review ? <span className="tag tag-danger">review</span> : null}</td><td className="num">{fmt(Number(r.expected))}</td><td className="num">{fmt(Number(r.declared))}</td><td className="num">{fmt(Number(r.variance))}</td></tr>)}</tbody>
          </table>
        </Card>
      )}
    </>
  );
}
