import { z } from 'zod';
import {
  INCIDENT_KINDS, PASS_PRODUCTS, bookingSchema, bookingStatusAfterSale, canMoveDeparture, cashUp, checkPass, codeSchema,
  departureSchema, fareBetween, idSchema, isoDateSchema, nextParcelStatus, parcelAcceptSchema, parcelFee, passPrice, seatsFree,
  stopBySeq, ticketCode, type DepartureStatus, type ParcelStatus, type PassProduct, type Stop, type WeightBand,
} from '@ridemesh/shared';
import { parseJson, type Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

export const ROLES = { AGENT: 'STOP_AGENT', CREW: 'CREW', DISPATCHER: 'DISPATCHER' } as const;

function requireRole(ctx: RequestContext, ...roles: string[]): void {
  if (!roles.some((r) => ctx.roles.includes(r))) throw new DomainError(`Requires role ${roles.join(' or ')}`, 'FORBIDDEN');
}

interface Route { code: string; currency: string; fares: number[]; bands: WeightBand[]; tolerance: number; stops: Stop[] }

async function loadRoute(conn: Conn, code: string, ctx: RequestContext): Promise<Route> {
  if (!ctx.scopes.includes(code)) throw new DomainError(`Device is not scoped to ${code}`, 'FORBIDDEN');
  const [r] = await conn.query('SELECT * FROM routes WHERE code = ?', [code]);
  if (!r) throw new NotFoundError(`Route ${code}`);
  const stops = (await conn.query('SELECT seq, code, zone FROM stops WHERE route_code = ? ORDER BY seq', [code])).map((s: Stop) => ({ seq: Number(s.seq), code: s.code, zone: Number(s.zone) }));
  return { code, currency: r.currency, fares: parseJson(r.fares), bands: parseJson(r.parcel_bands), tolerance: Number(r.cash_tolerance), stops };
}

async function lockDeparture(conn: Conn, id: string, ctx: RequestContext) {
  const [d] = await conn.query('SELECT * FROM departures WHERE id = ? FOR UPDATE', [id]);
  if (!d) throw new NotFoundError('Departure');
  const route = await loadRoute(conn, d.route_code, ctx);
  return { d, route };
}

async function departureChange(conn: Conn, id: string): Promise<Change> {
  const [d] = await conn.query('SELECT * FROM departures WHERE id = ?', [id]);
  return { entity: 'departure', id, scope: d.route_code, data: { id, routeCode: d.route_code, serviceDate: d.service_date, departTime: d.depart_time, capacity: Number(d.capacity), vehicleCode: d.vehicle_code, status: d.status } };
}

async function bookingChange(conn: Conn, id: string): Promise<Change> {
  const [b] = await conn.query('SELECT * FROM bookings WHERE id = ?', [id]);
  return {
    entity: 'booking', id, scope: b.route_code,
    data: { id, departureId: b.departure_id, routeCode: b.route_code, ticketCode: b.ticket_code, fromSeq: Number(b.from_seq), toSeq: Number(b.to_seq), seats: Number(b.seats), fare: Number(b.fare), pay: b.pay, passCode: b.pass_code, channel: b.channel, status: b.status, soldBy: b.sold_by, soldOn: b.sold_on },
  };
}

async function passChange(conn: Conn, code: string): Promise<Change> {
  const [p] = await conn.query('SELECT * FROM passes WHERE code = ?', [code]);
  return { entity: 'pass', id: code, scope: p.route_code, data: { id: code, code, routeCode: p.route_code, product: p.product, ridesLeft: Number(p.rides_left), validUntil: p.valid_until, price: Number(p.price), issuedOn: p.issued_on } };
}

async function parcelChange(conn: Conn, id: string): Promise<Change> {
  const [p] = await conn.query('SELECT * FROM parcels WHERE id = ?', [id]);
  // The collection code stays on the server and the sending device: crews never see it.
  return {
    entity: 'parcel', id, scope: p.route_code,
    data: { id, routeCode: p.route_code, fromSeq: Number(p.from_seq), toSeq: Number(p.to_seq), grams: Number(p.grams), fee: Number(p.fee), pay: p.pay, status: p.status, departureId: p.departure_id, acceptedOn: p.accepted_on, history: parseJson(p.history) },
  };
}

const todayIso = () => new Date().toISOString().slice(0, 10);
const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

const moveSchema = z.object({ id: idSchema, from: z.string(), to: z.enum(['BOARDING', 'DEPARTED', 'ARRIVED', 'CANCELLED']) });
const boardSchema = z.object({ departureId: idSchema, ticketCode: z.string().regex(/^[2-9A-HJ-NP-Z]{6}$/), atSeq: z.number().int().min(1) });
const passIssueSchema = z.object({ code: z.string().regex(/^PASS_[A-Z0-9]{4,12}$/), routeCode: codeSchema, product: z.enum(Object.keys(PASS_PRODUCTS) as [PassProduct, ...PassProduct[]]), pay: z.enum(['CASH', 'MOBILE_MONEY']), issuedOn: isoDateSchema });
const parcelMoveSchema = z.object({ id: idSchema, from: z.string(), departureId: idSchema.optional(), collectCode: z.string().regex(/^\d{4}$/).optional(), on: isoDateSchema });
const cashUpSchema = z.object({ id: idSchema, routeCode: codeSchema, serviceDate: isoDateSchema, declared: z.number().int().min(0) });
const incidentSchema = z.object({ id: idSchema, departureId: idSchema, kind: z.enum(INCIDENT_KINDS), delayMinutes: z.number().int().min(0).max(600), atSeq: z.number().int().min(1), reportedAt: z.string().datetime() });

async function refundPassRide(conn: Conn, passCode: string | null): Promise<Change[]> {
  if (!passCode) return [];
  await conn.query('UPDATE passes SET rides_left = rides_left + 1 WHERE code = ?', [passCode]);
  return [await passChange(conn, passCode)];
}

export const shuttleCommands: CommandRegistry = {
  async 'departure.schedule'(conn, raw, ctx) {
    requireRole(ctx, ROLES.DISPATCHER);
    const d = departureSchema.parse(raw);
    await loadRoute(conn, d.routeCode, ctx);
    await conn.query('INSERT INTO departures (id, route_code, service_date, depart_time, capacity, vehicle_code) VALUES (?, ?, ?, ?, ?, ?)', [d.id, d.routeCode, d.serviceDate, d.departTime, d.capacity, d.vehicleCode]);
    return [await departureChange(conn, d.id)];
  },

  /** Crew moves the departure along; arrival turns unboarded tickets into no-shows, cancellation voids them. */
  async 'departure.move'(conn, raw, ctx) {
    requireRole(ctx, ROLES.CREW, ROLES.DISPATCHER);
    const m = moveSchema.parse(raw);
    const { d } = await lockDeparture(conn, m.id, ctx);
    if (d.status !== m.from) throw new ConflictError(`Departure is already ${d.status}`, { status: d.status });
    invariant(canMoveDeparture(d.status as DepartureStatus, m.to), `Cannot go from ${d.status} to ${m.to}`);
    if (m.to === 'CANCELLED') requireRole(ctx, ROLES.DISPATCHER);
    await conn.query('UPDATE departures SET status = ? WHERE id = ?', [m.to, m.id]);
    const changes: Change[] = [await departureChange(conn, m.id)];
    if (m.to === 'ARRIVED' || m.to === 'CANCELLED') {
      const open = await conn.query("SELECT id, pass_code FROM bookings WHERE departure_id = ? AND status = 'BOOKED' FOR UPDATE", [m.id]);
      for (const b of open) {
        await conn.query('UPDATE bookings SET status = ? WHERE id = ?', [m.to === 'ARRIVED' ? 'NO_SHOW' : 'CANCELLED', b.id]);
        changes.push(await bookingChange(conn, b.id));
        if (m.to === 'CANCELLED') changes.push(...(await refundPassRide(conn, b.pass_code)));
      }
    }
    return changes;
  },

  /** Sell seats on a departure. Seats are counted per leg, so a seat freed at a stop can be resold. */
  async 'booking.create'(conn, raw, ctx) {
    const b = bookingSchema.parse(raw);
    requireRole(ctx, ...(b.channel === 'ON_BOARD' ? [ROLES.CREW] : [ROLES.AGENT, ROLES.DISPATCHER]));
    const { d, route } = await lockDeparture(conn, b.departureId, ctx);
    const open = b.channel === 'ON_BOARD' ? ['BOARDING', 'DEPARTED'] : ['SCHEDULED', 'BOARDING'];
    invariant(open.includes(d.status), `Departure is ${d.status}: ${b.channel === 'ON_BOARD' ? 'on-board sales need a running trip' : 'agent sales close at departure'}`);
    stopBySeq(route.stops, b.fromSeq);
    stopBySeq(route.stops, b.toSeq);
    const holds = (await conn.query("SELECT from_seq, to_seq, seats FROM bookings WHERE departure_id = ? AND status IN ('BOOKED', 'BOARDED')", [b.departureId]))
      .flatMap((h: { from_seq: number; to_seq: number; seats: number }) => Array.from({ length: Number(h.seats) }, () => ({ fromSeq: Number(h.from_seq), toSeq: Number(h.to_seq) })));
    const free = seatsFree(Number(d.capacity), holds, route.stops.length, b.fromSeq, b.toSeq);
    if (free < b.seats) throw new ConflictError(`Only ${free} seat(s) left between stops ${b.fromSeq} and ${b.toSeq}`, { free });

    const changes: Change[] = [];
    let fare = fareBetween(route.stops, route.fares, b.fromSeq, b.toSeq) * b.seats;
    if (b.pay === 'PASS') {
      const [p] = await conn.query('SELECT * FROM passes WHERE code = ? FOR UPDATE', [b.passCode]);
      if (!p) throw new NotFoundError(`Pass ${b.passCode}`);
      const problem = checkPass({ code: p.code, ridesLeft: Number(p.rides_left), validUntil: p.valid_until, routeCode: p.route_code }, d.route_code, d.service_date);
      invariant(!problem, problem ?? '');
      await conn.query('UPDATE passes SET rides_left = rides_left - 1 WHERE code = ?', [b.passCode]);
      changes.push(await passChange(conn, b.passCode!));
      fare = 0;
    }
    await conn.query(
      'INSERT INTO bookings (id, departure_id, route_code, ticket_code, from_seq, to_seq, seats, fare, pay, pass_code, channel, status, sold_by, sold_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [b.id, b.departureId, d.route_code, ticketCode(b.id), b.fromSeq, b.toSeq, b.seats, fare, b.pay, b.passCode, b.channel, bookingStatusAfterSale(b.channel), ctx.actorId, todayIso()],
    );
    changes.unshift(await bookingChange(conn, b.id));
    return changes;
  },

  /** Crew checks a ticket at the door. Boarding is only allowed at the ticket's own stop. */
  async 'booking.board'(conn, raw, ctx) {
    requireRole(ctx, ROLES.CREW);
    const m = boardSchema.parse(raw);
    const { d } = await lockDeparture(conn, m.departureId, ctx);
    invariant(['BOARDING', 'DEPARTED'].includes(d.status), `Departure is ${d.status}`);
    const [b] = await conn.query('SELECT * FROM bookings WHERE ticket_code = ? FOR UPDATE', [m.ticketCode]);
    if (!b || b.departure_id !== m.departureId) throw new DomainError(`Ticket ${m.ticketCode} is not for this departure`);
    invariant(b.status === 'BOOKED', `Ticket ${m.ticketCode} is ${b.status.toLowerCase()}`);
    invariant(Number(b.from_seq) === m.atSeq, `Ticket boards at stop ${b.from_seq}, not ${m.atSeq}`);
    await conn.query("UPDATE bookings SET status = 'BOARDED' WHERE id = ?", [b.id]);
    return [await bookingChange(conn, b.id)];
  },

  async 'booking.cancel'(conn, raw, ctx) {
    requireRole(ctx, ROLES.AGENT, ROLES.DISPATCHER);
    const { id } = z.object({ id: idSchema }).parse(raw);
    const [b] = await conn.query('SELECT * FROM bookings WHERE id = ? FOR UPDATE', [id]);
    if (!b) throw new NotFoundError('Booking');
    const { d } = await lockDeparture(conn, b.departure_id, ctx);
    invariant(b.status === 'BOOKED', `Ticket is ${b.status.toLowerCase()}`);
    invariant(['SCHEDULED', 'BOARDING'].includes(d.status), 'The vehicle has left: the ticket can no longer be cancelled');
    await conn.query("UPDATE bookings SET status = 'CANCELLED' WHERE id = ?", [id]);
    return [await bookingChange(conn, id), ...(await refundPassRide(conn, b.pass_code))];
  },

  async 'pass.issue'(conn, raw, ctx) {
    requireRole(ctx, ROLES.AGENT);
    const p = passIssueSchema.parse(raw);
    const route = await loadRoute(conn, p.routeCode, ctx);
    const product = PASS_PRODUCTS[p.product];
    const price = passPrice(p.product, route.fares[0]!);
    await conn.query('INSERT INTO passes (code, route_code, product, rides_left, valid_until, price, pay, issued_by, issued_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      p.code, p.routeCode, p.product, product.rides, addDays(p.issuedOn, product.days), price, p.pay, ctx.actorId, p.issuedOn,
    ]);
    return [await passChange(conn, p.code)];
  },

  async 'parcel.accept'(conn, raw, ctx) {
    requireRole(ctx, ROLES.AGENT);
    const p = parcelAcceptSchema.parse(raw);
    const route = await loadRoute(conn, p.routeCode, ctx);
    invariant(p.toSeq > p.fromSeq, 'Destination must be after the origin stop');
    const zones = Math.abs(stopBySeq(route.stops, p.toSeq).zone - stopBySeq(route.stops, p.fromSeq).zone);
    const fee = parcelFee(route.bands, p.grams, zones);
    await conn.query('INSERT INTO parcels (id, route_code, from_seq, to_seq, grams, fee, pay, collect_code, accepted_by, accepted_on, history) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      p.id, p.routeCode, p.fromSeq, p.toSeq, p.grams, fee, p.pay, p.collectCode, ctx.actorId, p.acceptedOn, JSON.stringify([{ status: 'ACCEPTED', on: p.acceptedOn, by: ctx.actorId }]),
    ]);
    return [await parcelChange(conn, p.id)];
  },

  /** Custody chain: accepted → loaded (onto a boarding departure) → unloaded → collected (with the code). */
  async 'parcel.advance'(conn, raw, ctx) {
    const m = parcelMoveSchema.parse(raw);
    const [p] = await conn.query('SELECT * FROM parcels WHERE id = ? FOR UPDATE', [m.id]);
    if (!p) throw new NotFoundError('Parcel');
    await loadRoute(conn, p.route_code, ctx);
    if (p.status !== m.from) throw new ConflictError(`Parcel is already ${p.status}`, { status: p.status });
    const to = nextParcelStatus(p.status as ParcelStatus);
    invariant(to, 'Parcel journey is complete');
    let departureId = p.departure_id;
    if (to === 'LOADED') {
      requireRole(ctx, ROLES.CREW);
      invariant(m.departureId, 'Choose the departure the parcel is loaded on');
      const { d } = await lockDeparture(conn, m.departureId, ctx);
      invariant(d.route_code === p.route_code && d.status === 'BOARDING', 'Parcels are loaded onto a boarding departure on the same route');
      departureId = m.departureId;
    } else if (to === 'UNLOADED') {
      requireRole(ctx, ROLES.CREW);
    } else {
      requireRole(ctx, ROLES.AGENT);
      invariant(m.collectCode === p.collect_code, 'Wrong collection code');
    }
    const history = [...parseJson<unknown[]>(p.history), { status: to, on: m.on, by: ctx.actorId }];
    await conn.query('UPDATE parcels SET status = ?, departure_id = ?, history = ? WHERE id = ?', [to, departureId, JSON.stringify(history), m.id]);
    return [await parcelChange(conn, m.id)];
  },

  /** End-of-shift cash count against every cash sale this person made that day. */
  async 'shift.cashUp'(conn, raw, ctx) {
    requireRole(ctx, ROLES.CREW, ROLES.AGENT);
    const c = cashUpSchema.parse(raw);
    const route = await loadRoute(conn, c.routeCode, ctx);
    const lines: number[] = [
      ...(await conn.query("SELECT fare FROM bookings WHERE sold_by = ? AND sold_on = ? AND pay = 'CASH' AND status <> 'CANCELLED'", [ctx.actorId, c.serviceDate])).map((r: { fare: number }) => Number(r.fare)),
      ...(await conn.query("SELECT price FROM passes WHERE issued_by = ? AND issued_on = ? AND pay = 'CASH'", [ctx.actorId, c.serviceDate])).map((r: { price: number }) => Number(r.price)),
      ...(await conn.query("SELECT fee FROM parcels WHERE accepted_by = ? AND accepted_on = ? AND pay = 'CASH'", [ctx.actorId, c.serviceDate])).map((r: { fee: number }) => Number(r.fee)),
    ];
    const result = cashUp(lines, c.declared, route.tolerance);
    await conn.query('INSERT INTO cashups (id, route_code, actor_id, service_date, expected, declared, variance, status, needs_review) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      c.id, c.routeCode, ctx.actorId, c.serviceDate, result.expected, result.declared, result.variance, result.status, result.needsReview,
    ]);
    return [{ entity: 'cashUp', id: c.id, scope: c.routeCode, data: { id: c.id, routeCode: c.routeCode, actorId: ctx.actorId, serviceDate: c.serviceDate, ...result } }];
  },

  async 'incident.report'(conn, raw, ctx) {
    requireRole(ctx, ROLES.CREW, ROLES.DISPATCHER);
    const i = incidentSchema.parse(raw);
    const { d, route } = await lockDeparture(conn, i.departureId, ctx);
    stopBySeq(route.stops, i.atSeq);
    await conn.query('INSERT INTO incidents (id, departure_id, kind, delay_minutes, at_seq, reported_by, reported_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      i.id, i.departureId, i.kind, i.delayMinutes, i.atSeq, ctx.actorId, i.reportedAt.slice(0, 23).replace('T', ' '),
    ]);
    return [{ entity: 'incident', id: i.id, scope: d.route_code, data: { ...i, routeCode: d.route_code, reportedBy: ctx.actorId } }];
  },
};
