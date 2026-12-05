import { describe, expect, it } from 'vitest';
import {
  bookingSchema, canMoveDeparture, cashUp, checkPass, fareBetween, legLoad, loadFactorBps, nextParcelStatus,
  parcelFee, passPrice, seatsFree, ticketCode, zoneFare, type Stop,
} from './shuttle';

const STOPS: Stop[] = [
  { seq: 1, code: 'STOP_A', zone: 1 }, { seq: 2, code: 'STOP_B', zone: 1 }, { seq: 3, code: 'STOP_C', zone: 2 },
  { seq: 4, code: 'STOP_D', zone: 3 }, { seq: 5, code: 'STOP_E', zone: 3 },
];
const FARES = [500, 800, 1_000];

describe('fares', () => {
  it('prices by zones crossed', () => {
    expect(zoneFare(FARES, 1, 1)).toBe(500);
    expect(zoneFare(FARES, 1, 3)).toBe(1_000);
    expect(zoneFare(FARES, 1, 9)).toBe(1_000);
    expect(fareBetween(STOPS, FARES, 2, 3)).toBe(800);
    expect(() => fareBetween(STOPS, FARES, 3, 3)).toThrow();
  });
});

describe('seats by leg', () => {
  const holds = [{ fromSeq: 1, toSeq: 3 }, { fromSeq: 1, toSeq: 5 }, { fromSeq: 3, toSeq: 5 }];
  it('counts riders per leg', () => {
    expect(legLoad(holds, 5)).toEqual([2, 2, 2, 2]);
  });
  it('lets a seat be resold after the rider gets off', () => {
    expect(seatsFree(2, [{ fromSeq: 1, toSeq: 3 }, { fromSeq: 1, toSeq: 3 }], 5, 3, 5)).toBe(2);
    expect(seatsFree(2, [{ fromSeq: 1, toSeq: 3 }, { fromSeq: 1, toSeq: 3 }], 5, 2, 4)).toBe(0);
  });
  it('computes load factor', () => {
    expect(loadFactorBps(4, holds, 5)).toBe(5_000);
  });
});

describe('tickets and departures', () => {
  it('makes readable 6-character codes', () => {
    const c = ticketCode('0f8fad5b-d9cb-469f-a165-70867728950e');
    expect(c).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(ticketCode('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(c);
  });
  it('moves departures forward only', () => {
    expect(canMoveDeparture('SCHEDULED', 'BOARDING')).toBe(true);
    expect(canMoveDeparture('SCHEDULED', 'DEPARTED')).toBe(false);
    expect(canMoveDeparture('DEPARTED', 'CANCELLED')).toBe(false);
  });
  it('requires a pass code only for pass payments', () => {
    const base = { id: crypto.randomUUID(), departureId: crypto.randomUUID(), fromSeq: 1, toSeq: 3, seats: 1, channel: 'AGENT' as const };
    expect(bookingSchema.safeParse({ ...base, pay: 'PASS', passCode: null }).success).toBe(false);
    expect(bookingSchema.safeParse({ ...base, pay: 'PASS', passCode: 'PASS_AB12' }).success).toBe(true);
    expect(bookingSchema.safeParse({ ...base, pay: 'PASS', passCode: 'PASS_AB12', seats: 2 }).success).toBe(false);
  });
});

describe('passes', () => {
  const pass = { code: 'PASS_AB12', ridesLeft: 1, validUntil: '2026-12-31', routeCode: 'ROUTE_01' };
  it('checks route, expiry and balance', () => {
    expect(checkPass(pass, 'ROUTE_01', '2026-12-01')).toBeNull();
    expect(checkPass(pass, 'ROUTE_02', '2026-12-01')).toMatch(/for ROUTE_01/);
    expect(checkPass(pass, 'ROUTE_01', '2027-01-01')).toMatch(/expired/);
    expect(checkPass({ ...pass, ridesLeft: 0 }, 'ROUTE_01', '2026-12-01')).toMatch(/no rides/);
  });
  it('prices bundles with a discount', () => {
    expect(passPrice('RIDES_10', 500)).toBe(4_500);
    expect(passPrice('RIDES_40', 520)).toBe(16_600);
  });
});

describe('parcels and cash', () => {
  it('prices by weight and distance', () => {
    const bands = [{ upToGrams: 2_000, fee: 1_000 }, { upToGrams: 10_000, fee: 2_000 }, { upToGrams: null, fee: 4_000 }];
    expect(parcelFee(bands, 500, 0)).toBe(1_000);
    expect(parcelFee(bands, 5_000, 2)).toBe(3_000);
    expect(parcelFee(bands, 25_000, 1)).toBe(5_000);
  });
  it('follows the custody chain', () => {
    expect(nextParcelStatus('ACCEPTED')).toBe('LOADED');
    expect(nextParcelStatus('COLLECTED')).toBeNull();
  });
  it('reconciles a shift', () => {
    expect(cashUp([500, 800, 1_000], 2_200, 50)).toEqual({ expected: 2_300, declared: 2_200, variance: -100, status: 'SHORT', needsReview: true });
    expect(cashUp([500], 500, 0).status).toBe('BALANCED');
  });
});
