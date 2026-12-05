import { Router } from 'express';
import { z } from 'zod';
import { codeSchema, isoDateSchema, legLoad, loadFactorBps } from '@ridemesh/shared';
import { pool } from '../db/pool';
import { DomainError } from '../errors';
import { ah, ctxOf, requireRole } from '../http/context';

export const domainRouter = Router();

const q = z.object({ route: codeSchema, date: isoDateSchema });

/** Seats sold per leg, load factor and takings per departure for one day. */
domainRouter.get(
  '/reports/load',
  ah(async (req, res) => {
    const { route, date } = q.parse(req.query);
    if (!ctxOf(res).scopes.includes(route)) throw new DomainError(`Not scoped to ${route}`, 'FORBIDDEN');
    const [{ n: stopCount }] = await pool.query('SELECT COUNT(*) AS n FROM stops WHERE route_code = ?', [route]);
    const departures = await pool.query('SELECT id, depart_time, capacity, vehicle_code, status FROM departures WHERE route_code = ? AND service_date = ? ORDER BY depart_time', [route, date]);
    const rows = [];
    for (const d of departures) {
      const bookings: Array<{ from_seq: number; to_seq: number; seats: number; fare: number; pay: string; status: string }> = await pool.query(
        'SELECT from_seq, to_seq, seats, fare, pay, status FROM bookings WHERE departure_id = ?',
        [d.id],
      );
      const live = bookings.filter((b) => b.status === 'BOOKED' || b.status === 'BOARDED');
      const holds = live.flatMap((b) => Array.from({ length: Number(b.seats) }, () => ({ fromSeq: Number(b.from_seq), toSeq: Number(b.to_seq) })));
      rows.push({
        id: d.id, departTime: d.depart_time, vehicleCode: d.vehicle_code, status: d.status, capacity: Number(d.capacity),
        legs: legLoad(holds, Number(stopCount)), loadFactorBps: loadFactorBps(Number(d.capacity), holds, Number(stopCount)),
        riders: holds.length, noShows: bookings.filter((b) => b.status === 'NO_SHOW').length,
        cash: live.filter((b) => b.pay === 'CASH').reduce((s, b) => s + Number(b.fare), 0),
        mobile: live.filter((b) => b.pay === 'MOBILE_MONEY').reduce((s, b) => s + Number(b.fare), 0),
        passRides: live.filter((b) => b.pay === 'PASS').length,
      });
    }
    res.json({ rows });
  }),
);

/** Cash-ups for the day, the ones outside tolerance first. Dispatchers only. */
domainRouter.get(
  '/reports/cashups',
  requireRole('DISPATCHER'),
  ah(async (req, res) => {
    const { route, date } = q.parse(req.query);
    const rows = await pool.query(
      'SELECT actor_id, expected, declared, variance, status, needs_review FROM cashups WHERE route_code = ? AND service_date = ? ORDER BY needs_review DESC, ABS(variance) DESC',
      [route, date],
    );
    res.json({ rows });
  }),
);
