import { z } from 'zod';
import { sumMinor } from './money';
import { codeSchema, idSchema, isoDateSchema } from './sync';

/* ------------------------------------------------------------------ *
 * Corridors, stops and fares                                          *
 * ------------------------------------------------------------------ */

export interface Stop {
  seq: number;
  code: string;
  zone: number;
}

/**
 * Zone fare matrix: fares[k] is the fare for a trip crossing k zone boundaries
 * (k = |zoneTo - zoneFrom|). The last entry applies to longer trips.
 */
export function zoneFare(fares: number[], fromZone: number, toZone: number): number {
  if (!fares.length) throw new RangeError('Fare table is empty');
  const k = Math.abs(toZone - fromZone);
  return fares[Math.min(k, fares.length - 1)]!;
}

export function stopBySeq(stops: Stop[], seq: number): Stop {
  const s = stops.find((x) => x.seq === seq);
  if (!s) throw new RangeError(`Stop #${seq} is not on this corridor`);
  return s;
}

export function fareBetween(stops: Stop[], fares: number[], fromSeq: number, toSeq: number): number {
  if (toSeq <= fromSeq) throw new RangeError('Destination must be after the boarding stop');
  return zoneFare(fares, stopBySeq(stops, fromSeq).zone, stopBySeq(stops, toSeq).zone);
}

/* ------------------------------------------------------------------ *
 * Seat inventory by leg                                               *
 * ------------------------------------------------------------------ */

export interface SeatHold {
  fromSeq: number;
  toSeq: number;
}

/**
 * A seat is used on every leg between boarding and alighting, so the same seat
 * can be sold twice on one departure (A→C, then C→E). Returns riders per leg,
 * where leg i runs from stop i to stop i+1.
 */
export function legLoad(holds: SeatHold[], stopCount: number): number[] {
  const load = new Array<number>(Math.max(0, stopCount - 1)).fill(0);
  for (const h of holds) for (let i = h.fromSeq; i < h.toSeq; i++) if (i - 1 >= 0 && i - 1 < load.length) load[i - 1]!++;
  return load;
}

export function seatsFree(capacity: number, holds: SeatHold[], stopCount: number, fromSeq: number, toSeq: number): number {
  const load = legLoad(holds, stopCount);
  const peak = Math.max(0, ...load.slice(fromSeq - 1, toSeq - 1));
  return capacity - peak;
}

/** Share of seat-legs sold, in basis points. */
export function loadFactorBps(capacity: number, holds: SeatHold[], stopCount: number): number {
  const legs = stopCount - 1;
  if (capacity <= 0 || legs <= 0) return 0;
  return Math.round((sumMinor(legLoad(holds, stopCount)) * 10_000) / (capacity * legs));
}

/** Short ticket code read out loud at the door: no 0/O/1/I to avoid mistakes. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function ticketCode(uuid: string): string {
  const hex = uuid.replace(/-/g, '');
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHABET[parseInt(hex.slice(i * 4, i * 4 + 4), 16) % ALPHABET.length];
  return out;
}

/* ------------------------------------------------------------------ *
 * Departures and bookings                                             *
 * ------------------------------------------------------------------ */

export const DEPARTURE_FLOW = ['SCHEDULED', 'BOARDING', 'DEPARTED', 'ARRIVED'] as const;
export type DepartureStatus = (typeof DEPARTURE_FLOW)[number] | 'CANCELLED';

export function canMoveDeparture(from: DepartureStatus, to: DepartureStatus): boolean {
  if (to === 'CANCELLED') return from === 'SCHEDULED' || from === 'BOARDING';
  const i = DEPARTURE_FLOW.indexOf(from as (typeof DEPARTURE_FLOW)[number]);
  return i >= 0 && DEPARTURE_FLOW[i + 1] === to;
}

export const departureSchema = z.object({
  id: idSchema,
  routeCode: codeSchema,
  serviceDate: isoDateSchema,
  departTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
  capacity: z.number().int().min(4).max(80),
  vehicleCode: codeSchema,
});
export type DepartureInput = z.infer<typeof departureSchema>;

export const PAY_METHODS = ['CASH', 'MOBILE_MONEY', 'PASS'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export const bookingSchema = z
  .object({
    id: idSchema,
    departureId: idSchema,
    fromSeq: z.number().int().min(1),
    toSeq: z.number().int().min(2),
    seats: z.number().int().min(1).max(6),
    pay: z.enum(PAY_METHODS),
    passCode: z.string().regex(/^PASS_[A-Z0-9]{4,12}$/).nullable(),
    channel: z.enum(['AGENT', 'ON_BOARD']),
  })
  .refine((b) => b.toSeq > b.fromSeq, { message: 'Destination must be after the boarding stop', path: ['toSeq'] })
  .refine((b) => (b.pay === 'PASS') === (b.passCode !== null), { message: 'A pass code is required when paying by pass', path: ['passCode'] })
  .refine((b) => b.pay !== 'PASS' || b.seats === 1, { message: 'A pass covers one seat', path: ['seats'] });
export type BookingInput = z.infer<typeof bookingSchema>;

/** Walk-up riders on board pay cash or mobile money; pass riders board with their pass. */
export function bookingStatusAfterSale(channel: BookingInput['channel']): 'BOOKED' | 'BOARDED' {
  return channel === 'ON_BOARD' ? 'BOARDED' : 'BOOKED';
}

/* ------------------------------------------------------------------ *
 * Ride passes                                                         *
 * ------------------------------------------------------------------ */

export interface PassState {
  code: string;
  ridesLeft: number;
  validUntil: string;
  routeCode: string;
}

export function checkPass(p: PassState, routeCode: string, on: string): string | null {
  if (p.routeCode !== routeCode) return `Pass ${p.code} is for ${p.routeCode}`;
  if (on > p.validUntil) return `Pass ${p.code} expired on ${p.validUntil}`;
  if (p.ridesLeft <= 0) return `Pass ${p.code} has no rides left`;
  return null;
}

export const PASS_PRODUCTS = {
  RIDES_10: { rides: 10, days: 30, discountBps: 1_000 },
  RIDES_40: { rides: 40, days: 45, discountBps: 2_000 },
} as const;
export type PassProduct = keyof typeof PASS_PRODUCTS;

/** Pass price = rides × base fare (1 zone) minus the product discount, rounded down to whole units of 50. */
export function passPrice(product: PassProduct, baseFare: number): number {
  const p = PASS_PRODUCTS[product];
  const gross = p.rides * baseFare;
  const net = gross - Math.floor((gross * p.discountBps) / 10_000);
  return net - (net % 50);
}

/* ------------------------------------------------------------------ *
 * Parcels: weight bands and custody chain                             *
 * ------------------------------------------------------------------ */

export interface WeightBand {
  upToGrams: number | null;
  fee: number;
}

export function parcelFee(bands: WeightBand[], grams: number, zonesCrossed: number, perZoneBps = 2_500): number {
  const band = bands.find((b) => b.upToGrams === null || grams <= b.upToGrams);
  if (!band) throw new RangeError('No weight band covers this parcel');
  return band.fee + Math.floor((band.fee * perZoneBps * zonesCrossed) / 10_000);
}

export const PARCEL_FLOW = ['ACCEPTED', 'LOADED', 'UNLOADED', 'COLLECTED'] as const;
export type ParcelStatus = (typeof PARCEL_FLOW)[number] | 'RETURNED';

export function nextParcelStatus(s: ParcelStatus): ParcelStatus | null {
  const i = PARCEL_FLOW.indexOf(s as (typeof PARCEL_FLOW)[number]);
  return i >= 0 ? (PARCEL_FLOW[i + 1] ?? null) : null;
}

/** Parcels waiting at the destination for longer than this go back to the sender's stop. */
export const PARCEL_HOLD_DAYS = 7;

export const parcelAcceptSchema = z.object({
  id: idSchema,
  routeCode: codeSchema,
  fromSeq: z.number().int().min(1),
  toSeq: z.number().int().min(2),
  grams: z.number().int().min(1).max(30_000),
  pay: z.enum(['CASH', 'MOBILE_MONEY']),
  /** 4 digits given to the receiver by the sender; never a phone number. */
  collectCode: z.string().regex(/^\d{4}$/),
  acceptedOn: isoDateSchema,
});
export type ParcelAcceptInput = z.infer<typeof parcelAcceptSchema>;

/* ------------------------------------------------------------------ *
 * Cash-up                                                             *
 * ------------------------------------------------------------------ */

export interface CashUp {
  expected: number;
  declared: number;
  variance: number;
  status: 'BALANCED' | 'SHORT' | 'OVER';
  needsReview: boolean;
}

/** Variance within the tolerance is accepted; beyond it a dispatcher reviews the shift. */
export function cashUp(cashLines: number[], declared: number, tolerance: number): CashUp {
  const expected = sumMinor(cashLines);
  const variance = declared - expected;
  return { expected, declared, variance, status: variance === 0 ? 'BALANCED' : variance < 0 ? 'SHORT' : 'OVER', needsReview: Math.abs(variance) > tolerance };
}

export const INCIDENT_KINDS = ['DELAY', 'BREAKDOWN', 'ACCIDENT', 'ROAD_CLOSED', 'OVERLOAD_REFUSED'] as const;
