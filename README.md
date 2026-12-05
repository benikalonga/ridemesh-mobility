# Ridemesh

**Mobile-first, offline-first PWA for shared shuttle and parcel operators.** Stop agents sell seats
and accept parcels at the roadside, crews check tickets at the door and sell walk-up fares on
board, and dispatchers plan departures and review the day's cash. It runs on a phone with patchy
coverage: every sale, boarding and hand-over is recorded locally and synced later.

Ridemesh is a people-and-parcels mobility platform like a ride-hailing app, but built for
**fixed corridors** (minibus and shuttle lines) where seats are shared and sold by stop.

## Features

### Departures (`DISPATCHER`)
* Schedule departures per corridor, day, time and vehicle code with a seat count.
* Each departure shows a **per-leg load chart**: how full the vehicle is between each pair of stops.
* Status flow **scheduled → boarding → departed → arrived**, or cancelled before departure.
  Arrival turns tickets that never boarded into **no-shows**; cancellation voids them and gives
  pass rides back.

### Selling seats (`STOP_AGENT`)
* **Seats are counted per leg.** A seat sold from stop 1 to stop 3 can be sold again from stop 3
  to stop 8 on the same departure. Overselling any leg returns a conflict with the seats left.
* **Zone fares**: the fare depends on how many fare zones the trip crosses.
* Pay by cash, mobile money or **ride pass**.
* A readable **6-character ticket code** (no 0/O/1/I) is derived from the booking id, so the agent's
  phone and the server compute the same code. Tickets work at the door before they sync.
* Cancel a ticket until the vehicle leaves.

### On board (`CREW`)
* Pick the current stop and see the **manifest**: who is waiting here, who gets off here, who
  rides through, and parcels to unload.
* **Door check**: type the ticket code. It must belong to this departure, be unused, and board at
  this stop.
* **Walk-up fares** sold on board, checked against free seats on the remaining legs.
* **Incident reports**: delay, breakdown, accident, road closed, overload refused, with minutes lost.

### Ride passes
* Bundles of 10 or 40 rides valid 30 or 45 days, priced from the one-zone fare with a discount.
* A pass is tied to its corridor, covers one seat per booking, and is checked for expiry and rides
  left on the server.

### Parcels
* Price by **weight band**, plus 25 % per fare zone crossed.
* **Custody chain**: accepted at the stop → loaded onto a boarding departure → unloaded at the
  destination → collected. Each step records who and when.
* A random **4-digit collection code** goes to the sender. The receiver must give it; crews never
  see it, and the server refuses a wrong code.

### Cash-up
* Each agent or crew member declares the cash counted at the end of the day.
* The server totals **every cash sale that person made that day**: tickets, passes and parcels.
* Short or over beyond the corridor's tolerance is flagged for dispatcher review.

### Reports (online)
* **Load report**: riders per leg, load factor, no-shows, cash, mobile money and pass rides per departure.
* **Cash-ups**: the team's declared vs expected cash, the ones needing review first.

## Domain commands

| Command | Rules enforced server-side |
| --- | --- |
| `departure.schedule` | dispatcher only, one slot per corridor, day, time and vehicle |
| `departure.move` | forward-only flow with optimistic `from`, no-shows on arrival, voids + pass refunds on cancel |
| `booking.create` | sale window per channel, stops on the corridor, free seats on every leg, zone fare, pass checks |
| `booking.board` | departure running, ticket on this departure, unused, boarding at its own stop |
| `booking.cancel` | before the vehicle leaves, pass ride refunded |
| `pass.issue` | price from the base fare and product discount, validity window |
| `parcel.accept` / `parcel.advance` | weight band and zone pricing; custody order; loading onto a boarding departure; collection code |
| `shift.cashUp` | one per person and day, expected from that person's cash sales |
| `incident.report` | stop on the corridor, crew or dispatcher |

## Data model (MariaDB)

`routes` (fare table and parcel bands as JSON) → `stops` (sequence and zone), `departures` →
`bookings` (ticket code unique, `CHECK to_seq > from_seq`), `passes` (`CHECK rides_left ≥ 0`),
`parcels` (custody history as JSON), `cashups`, `incidents`.

## Sync scope

`X-Sync-Scope` = one or more **corridor codes** (e.g. `ROUTE_01`). Roles: `STOP_AGENT`, `CREW`,
`DISPATCHER`.

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict) end to end |
| Web client | React 18, React Router, Vite, `vite-plugin-pwa` (Workbox). **Mobile-first**, dark-first "night shift" theme with ticket-stub cards, sticky tab strip, 46 px touch targets |
| Offline store | IndexedDB via Dexie (`dexie-react-hooks` live queries) |
| API | Node.js 20+, Express, Zod validation |
| Database | MariaDB 10.6+ (InnoDB, utf8mb4) via the official `mariadb` connector |
| Tests | Vitest (pure domain logic in `packages/shared`) |
| Tooling | npm workspaces, `tsx` for dev, `tsup` for server builds. **No Docker required.** |

## Offline-first sync model

```
 ┌──────────── Browser / PWA ─────────────┐          ┌──────────── API (Express) ────────────┐
 │ React UI ──reads──▶ IndexedDB (Dexie)  │          │ POST /api/sync/push                    │
 │    │                     ▲             │  push    │   for each command (in order):         │
 │    └─ command ─▶ outbox ─┼─────────────┼────────▶ │   • idempotency check (mutationId)     │
 │       (+ optimistic row) │             │          │   • Zod validation + domain rules      │
 │                          │  pull       │          │   • write rows in ONE transaction      │
 │       change log ────────┴─────────────┼◀──────── │   • append snapshots to change log     │
 └────────────────────────────────────────┘          │ GET /api/sync/pull?since=<seq>         │
                                                     └──────────────── MariaDB ───────────────┘
```

* **Commands, not row diffs**, re-validated on the server against current state.
* **Exactly-once** via client UUIDs: replays return the stored result.
* **Optimistic UI**: provisional rows flagged `_pending`, written in the same Dexie transaction
  as the outbox entry.
* **Visible rejections** on the **Sync** screen (retry or discard).
* **Partitioned pull** by corridor; sync on start, `online`, tab focus, every 15 s, with
  exponential backoff. The service worker never caches `/api`.

## Getting started (no Docker)

Prerequisites: **Node.js ≥ 20.11** and **MariaDB ≥ 10.6**.

```bash
npm install
cp apps/server/.env.example apps/server/.env   # replace every CAPITALISED placeholder
npm run db:migrate
npm run db:seed                                 # ROUTE_01: 8 stops, 4 zones, 6 departures today
npm run dev                                     # API :4000 + PWA :5173
```

Keep the defaults on the **Device** screen (`ROUTE_01`, all roles) to try every screen.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with hot reload + Vite dev server with `/api` proxy |
| `npm run build` | Bundles the API and the PWA |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Vitest: zone fares, seats per leg, ticket codes, passes, parcels, cash-up |
| `npm run db:migrate` | Applies `apps/server/migrations/*.sql` in order (checksummed) |
| `npm run db:seed` | Placeholder corridor and departures, published to the change log |

## Identity & privacy

No passwords, API keys, tokens or personal data are in this repository.

* An **identity-aware gateway** (OIDC proxy, mTLS…) must inject `X-Actor-Id`, `X-Actor-Roles` and
  `X-Sync-Scope`; the *Device* screen sets them only for local development.
* Riders, senders and receivers are **never identified**: tickets, passes and parcels carry codes
  (`PASS_XXXXXX`, ticket codes, 4-digit collection codes). There are no name, phone or address
  fields. Stops and vehicles are codes (`STOP_01`, `VEHICLE_01`); organisation details are
  placeholders (`ORG_NAME`, `ORG_CONTACT`).
* `.env` is git-ignored; `.env.example` holds placeholders only. Helmet, strict CORS, 1 MB body
  limit, parameterised SQL and an append-only command log (`sync_mutations`).

## Repository layout

```
.
├── apps/server/        # Express API: migrations, domain commands, reports, sync engine
├── apps/web/           # React PWA: Dexie mirror + outbox, sync manager, screens
├── packages/shared/    # Zod schemas + pure domain logic (unit-tested)
├── .github/workflows/  # CI: typecheck, test, build
└── LICENSE             # MIT
```

## License

[MIT](./LICENSE) © 2026 benikalonga. Free to use, copy, modify, merge, publish, distribute,
sublicense and sell, for any purpose, provided the copyright and licence notice are kept.
