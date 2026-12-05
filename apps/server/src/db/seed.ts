import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/** One placeholder corridor with 8 stops in 4 fare zones and two vehicles. No people are stored. */
const ROUTE = {
  code: 'ROUTE_01', name: 'ROUTE_NAME', currency: 'CDF', cashTolerance: 50_000,
  fares: [100_000, 150_000, 200_000, 250_000],
  parcelBands: [{ upToGrams: 2_000, fee: 200_000 }, { upToGrams: 10_000, fee: 400_000 }, { upToGrams: null, fee: 700_000 }],
};
const STOPS = [1, 1, 1, 2, 2, 3, 3, 4].map((zone, i) => ({ seq: i + 1, code: `STOP_${String(i + 1).padStart(2, '0')}`, zone }));

async function main(): Promise<void> {
  await withTx(async (conn) => {
    const r = ROUTE;
    await conn.query('INSERT IGNORE INTO routes (code, name, currency, fares, parcel_bands, cash_tolerance) VALUES (?, ?, ?, ?, ?, ?)', [r.code, r.name, r.currency, JSON.stringify(r.fares), JSON.stringify(r.parcelBands), r.cashTolerance]);
    for (const s of STOPS) await conn.query('INSERT IGNORE INTO stops (route_code, seq, code, zone) VALUES (?, ?, ?, ?)', [r.code, s.seq, s.code, s.zone]);
    await emit(conn, [{ entity: 'route', id: r.code, scope: r.code, data: { id: r.code, ...r, stops: STOPS } }]);

    const today = new Date().toISOString().slice(0, 10);
    for (const [i, time] of ['06:30', '07:15', '08:00', '12:30', '17:00', '18:15'].entries()) {
      const id = crypto.randomUUID();
      const vehicle = i % 2 ? 'VEHICLE_02' : 'VEHICLE_01';
      const res = await conn.query('INSERT IGNORE INTO departures (id, route_code, service_date, depart_time, capacity, vehicle_code) VALUES (?, ?, ?, ?, ?, ?)', [id, r.code, today, time, 14, vehicle]);
      if (res.affectedRows) await emit(conn, [{ entity: 'departure', id, scope: r.code, data: { id, routeCode: r.code, serviceDate: today, departTime: time, capacity: 14, vehicleCode: vehicle, status: 'SCHEDULED' } }]);
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
