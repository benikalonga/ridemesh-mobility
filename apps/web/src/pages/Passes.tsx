import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { PASS_PRODUCTS, passPrice, type PassProduct } from '@ridemesh/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { today, useRoute } from '../hooks/useRoute';
import { syncManager } from '../sync/manager';

const newPassCode = () => 'PASS_' + crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();

export function Passes() {
  const { code, route, fmt, hasRole } = useRoute();
  const passes = useLiveQuery(() => db.passes.where('routeCode').equals(code).reverse().sortBy('issuedOn'), [code], []);
  const [product, setProduct] = useState<PassProduct>('RIDES_10');
  const [pay, setPay] = useState<'CASH' | 'MOBILE_MONEY'>('CASH');
  const [lookup, setLookup] = useState('');

  if (!route) return <Card><Empty>Route not downloaded yet.</Empty></Card>;
  const price = passPrice(product, route.fares[0] ?? 0);

  const issue = async (e: FormEvent) => {
    e.preventDefault();
    const input = { code: newPassCode(), routeCode: code, product, pay, issuedOn: today() };
    const p = PASS_PRODUCTS[product];
    const validUntil = new Date(Date.now() + p.days * 86_400_000).toISOString().slice(0, 10);
    await db.transaction('rw', db.passes, db.outbox, async () => {
      await db.passes.put({ id: input.code, code: input.code, routeCode: code, product, ridesLeft: p.rides, validUntil, price, issuedOn: input.issuedOn, _pending: 1 });
      await syncManager.enqueue('pass', 'issue', input, { table: 'passes', id: input.code });
    });
    setLookup(input.code);
  };

  const found = passes.filter((p) => !lookup || p.code.includes(lookup.toUpperCase()));
  return (
    <>
      {hasRole('STOP_AGENT') && (
        <Card title="Sell a ride pass">
          <form className="form" onSubmit={issue}>
            <div className="seg">
              {(Object.keys(PASS_PRODUCTS) as PassProduct[]).map((k) => (
                <button type="button" key={k} className={product === k ? 'on' : ''} onClick={() => setProduct(k)}>
                  {PASS_PRODUCTS[k].rides} rides · {PASS_PRODUCTS[k].days} days
                </button>
              ))}
            </div>
            <div className="seg">{(['CASH', 'MOBILE_MONEY'] as const).map((p) => <button type="button" key={p} className={pay === p ? 'on' : ''} onClick={() => setPay(p)}>{p.replace('_', ' ').toLowerCase()}</button>)}</div>
            <button className="primary">Issue pass · {fmt(price)}</button>
          </form>
        </Card>
      )}
      <Card title="Passes">
        <Field label="Find a pass"><input value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="PASS_…" /></Field>
        {found.length === 0 && <Empty>No pass found.</Empty>}
        <ul className="list">
          {found.slice(0, 50).map((p) => (
            <li key={p.code}>
              <span className="mono">{p.code} <PendingTag pending={p._pending} /></span>
              <span className={p.ridesLeft > 0 && p.validUntil >= today() ? 'tag tag-ok' : 'tag tag-danger'}>{p.ridesLeft} left · until {p.validUntil}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
