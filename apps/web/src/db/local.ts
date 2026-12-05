import type { Table } from 'dexie';
import type { DepartureStatus, ParcelStatus, PayMethod, Stop, WeightBand } from '@ridemesh/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Route { id: string; code: string; name: string; currency: 'USD' | 'CDF' | 'EUR' | 'XAF'; fares: number[]; parcelBands: WeightBand[]; cashTolerance: number; stops: Stop[] }
export interface Departure extends Pending { id: string; routeCode: string; serviceDate: string; departTime: string; capacity: number; vehicleCode: string; status: DepartureStatus }
export interface Booking extends Pending {
  id: string; departureId: string; routeCode: string; ticketCode: string; fromSeq: number; toSeq: number; seats: number; fare: number;
  pay: PayMethod; passCode: string | null; channel: 'AGENT' | 'ON_BOARD'; status: 'BOOKED' | 'BOARDED' | 'NO_SHOW' | 'CANCELLED'; soldBy: string; soldOn: string;
}
export interface Pass extends Pending { id: string; code: string; routeCode: string; product: string; ridesLeft: number; validUntil: string; price: number; issuedOn: string }
export interface Parcel extends Pending { id: string; routeCode: string; fromSeq: number; toSeq: number; grams: number; fee: number; pay: string; status: ParcelStatus; departureId: string | null; acceptedOn: string }
export interface CashUpRow extends Pending { id: string; routeCode: string; actorId: string; serviceDate: string; expected?: number; declared: number; variance?: number; status?: string; needsReview?: boolean }
export interface Incident extends Pending { id: string; departureId: string; kind: string; delayMinutes: number; atSeq: number; reportedAt: string }

class RidemeshDb extends BaseDb {
  declare routes: Table<Route, string>;
  declare departures: Table<Departure, string>;
  declare bookings: Table<Booking, string>;
  declare passes: Table<Pass, string>;
  declare parcels: Table<Parcel, string>;
  declare cashUps: Table<CashUpRow, string>;
  declare incidents: Table<Incident, string>;

  constructor() {
    super('ridemesh');
    this.version(1).stores({
      ...BASE_STORES,
      routes: 'id',
      departures: 'id, [routeCode+serviceDate]',
      bookings: 'id, departureId, ticketCode, [soldBy+soldOn]',
      passes: 'id, routeCode',
      parcels: 'id, routeCode, status',
      cashUps: 'id, [actorId+serviceDate]',
      incidents: 'id, departureId',
    });
  }
}

export const db = new RidemeshDb();

export const ENTITY_TABLES: Record<string, string> = {
  route: 'routes',
  departure: 'departures',
  booking: 'bookings',
  pass: 'passes',
  parcel: 'parcels',
  cashUp: 'cashUps',
  incident: 'incidents',
};

/** Booking rows still holding seats, expanded to one hold per seat. */
export function holdsOf(bookings: Booking[]) {
  return bookings
    .filter((b) => b.status === 'BOOKED' || b.status === 'BOARDED')
    .flatMap((b) => Array.from({ length: b.seats }, () => ({ fromSeq: b.fromSeq, toSeq: b.toSeq })));
}
