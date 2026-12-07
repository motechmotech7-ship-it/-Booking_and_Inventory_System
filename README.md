# Booking and Inventory System

A Node.js event booking and inventory system built with ES modules and Node
built-ins. It includes event and ticket-tier management, transactional seat
reservations, checkout holds, refunds, FIFO waitlist offers, attendee accounts,
organizer/staff authorization, and ticket check-in.

## Requirements

- Node.js v22.13.0 or newer

## Run locally

Use Node.js 22.13.0 or newer. Check the installed version:

```powershell
node --version
```

No `npm install` is needed; the project uses Node built-ins only. From the
repository root, run the tests and start the server:

```powershell
node --test
npm start
```

The server listens on port 3000 by default. Check it in another terminal:

```powershell
npm run check-health
```

The health endpoint is `GET http://localhost:3000/health` and returns
`{"status":"ok"}`. To use another port, set it before starting the server and
health check:

```powershell
$env:PORT = "3001"
npm start
```

In the second terminal:

```powershell
$env:PORT = "3001"
npm run check-health
```

### Initial and demo data

On first start, the app provides four inventory items: Cinema camera kit (3),
Field audio recorder (2), Portable projector (1), and Studio lighting kit (2).
Inventory changes are persisted in `data/inventory.json`. The ticketing SQLite
database is created at `data/ticketing.sqlite` by default; it starts without
users, events, or bookings. Set `DB_PATH` to use another database file.

There is no production-facing privileged-account seeder. Public signup creates
attendee accounts only. The automated test suite creates isolated, disposable
organizer, attendee, and staff fixtures directly through trusted test code.
Example fixture identities (not accounts available in a running server):

| Role | Test email | Test password |
|---|---|---|
| Organizer | `owner-a@example.test` | `a sufficiently long password` |
| Attendee | `attendee-a@example.test` | `a sufficiently long password` |
| Staff | `staff-a@example.test` | `a sufficiently long password` |

These are created in the tests' in-memory database and cannot be used to log in
to the persistent local server. Do not add privileged test accounts or fixed
credentials to production data.

## Five-minute demo

The deterministic scenarios below run against fresh test databases; they do not
change the local server's persisted data. Run each command from the repository
root. The tests report a passing scenario when the assertions succeed.

1. **0:00–0:45 — Start the app.** In one terminal run `npm start`, then show
   `http://localhost:3000/health` returning `{"status":"ok"}`.
2. **0:45–1:30 — Prevent overselling.** Run:
   `node --test test/ticketingConcurrency.test.js`. The test sends 50 concurrent
   attempts for the final seat and asserts one success and 49 `SOLD_OUT`
   results.
3. **1:30–2:15 — Refund once.** Run:
   `node --test test/refund.test.js`. It demonstrates the refund boundary and
   verifies repeated/concurrent cancellation does not refund or release seats
   more than once.
4. **2:15–3:15 — FIFO waitlist offer.** Run:
   `node --test test/ticketWaitlist.test.js`. It covers a released seat being
   reserved for the longest-waiting party, acceptance, expiry/decline handoff,
   and parties requesting two seats.
5. **3:15–5:00 — Check-in and repeat scan.** Run:
   `node --test test/authorization.test.js`. The fixture assigns staff to the
   event, scans a paid booking successfully (`200`, checked in), then repeats
   the scan and verifies it is rejected (`409`). It also verifies unauthorized
   staff/event combinations are refused.

   **QR forgery limitation:** the current scan endpoint receives a `bookingId`
   (`POST /events/:eventId/scan`); it does not yet verify a signed QR payload.
   A made-up or nonexistent ID is rejected as an unknown booking, and an ID for
   a different event is refused, but that is not cryptographic forgery
   protection. Do not present an edited/copied booking ID as a forged QR
   rejection or use this endpoint as proof of signed-ticket security. Signed QR
   payload verification must be implemented before that part of the demo can
   honestly claim forged tickets are rejected.

## Frontend

The Vite client proxies API requests to port `3000`. Start the API server in
one PowerShell terminal:

```powershell
npm start
```

Start the frontend in another terminal:

```powershell
npm --prefix client run dev
```

Open the URL Vite prints, usually `http://localhost:5173/`. Check the API
health endpoint with `npm run check-health`.

Inventory changes are saved in `data/inventory.json` and restored when the
server starts. This runtime data directory is ignored by Git.

## Project layout

- `src/domain/` — business rules for inventory, booking IDs, errors, and the waitlist
- `src/persistence/` — local JSON inventory store
- `src/server.js` — health and inventory HTTP API
- `scripts/` — demo, lookup benchmark, and health-check commands
- `test/` — Node's built-in test suite
- `docs/` — milestones, user stories, and the AI build log

Local secrets belong in `.env`, which is ignored by Git.

## Authentication

The HTTP API requires an `AUTH_SECRET` environment variable containing at least
32 bytes. For local development, create a `.env` file in the project root and
set a randomly generated value:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Copy the output into `.env` as `AUTH_SECRET=<generated-value>`. The server loads
this ignored file at startup; a secret supplied by the process environment takes
precedence. Never commit the `.env` file or put the signing secret in source.

Create an attendee account with `POST /auth/signup` and JSON `{ "email",
"password" }`. Passwords must be 12–256 characters; public signup always creates
an attendee, and any supplied `role` field is rejected. Organizer and staff
accounts must be provisioned through a trusted administrative process, never
through public signup. Login uses `POST /auth/login` with `{ "email",
"password" }`; invalid credentials always return the same response. Both
endpoints return a signed bearer token and public user details.

Send protected API requests with `Authorization: Bearer <token>`. Tokens are
HMAC-SHA256 signed and expire after one hour. Public event search and item
browsing remain available without a token. Organizers can manage events and
ticket tiers they own, and list bookings only for those events. An owning
organizer assigns staff with `PUT /events/:eventId/staff/:staffId` and removes
an assignment with `DELETE` on the same path. Attendees can book and manage
only their own bookings and tickets. Staff can only scan paid bookings for
events to which an organizer has assigned them, using
`POST /events/:eventId/scan` with `{ "bookingId" }`; a successful scan marks
the booking checked in. Unauthenticated protected requests return 401, while
authenticated requests outside the caller's role or ownership scope return 403.

Security response headers: `Content-Security-Policy` restricts executable and
embedded resources to the same origin; `X-Content-Type-Options: nosniff`
prevents browsers from guessing content types; `X-Frame-Options: DENY` blocks
framing to reduce clickjacking; `Referrer-Policy` limits cross-origin referrer
details; `Strict-Transport-Security` tells browsers to require HTTPS after a
secure response (deploy behind TLS for it to take effect).

In-memory per-IP rate limits allow 120 general requests per minute, 10 login
attempts per 15 minutes, and 30 scan attempts per minute. Limited requests
return 429 and a `Retry-After` header. Run `npm run build` before deployment;
the build check fails if a tracked `.env` file or recognized secret-looking
literal is present.

Organizer event creation and editing use `startAt`, an ISO-8601 datetime with
an explicit offset (for example, `2027-01-08T19:30:00-05:00`). Cancelling a
paid booking at least seven days before the event starts refunds 80% of its
amount, including exactly at the seven-day boundary. Cancellations closer to
the start or after the event receive 0%; amounts are rounded to the nearest
cent, with half-cent ties rounded up. Repeated or concurrent cancellation
releases inventory and records a refund at most once.

Attendees can join an event tier's FIFO waitlist with
`POST /events/:eventId/waitlist` and `{ "ticketTierId", "quantity" }`. When
enough seats are released for the longest-waiting party, they are reserved in
a one-minute offer. The attendee can accept or decline it with
`POST /bookings/:bookingId/waitlist/accept` or `/decline`; acceptance starts
the normal 15-minute checkout hold. Expired and declined offers release their
seats and are passed to the next waiting attendee. Unclaimed seats are not
offered to later parties if the oldest party does not fit.

Unpaid checkout holds are also expired by a stoppable background job that
runs once per second in production. Expiry changes the booking state and
releases reserved seats atomically, then makes any released seats available
for FIFO waitlist offers. The job uses the injected `Clock`; tests can inject
interval callbacks and stop the job without waiting for real time.

Ticketing and authentication services receive a shared `Clock` dependency with
`now()` returning Unix epoch milliseconds. Production uses the system clock;
tests can inject `createFakeClock()` and advance it deterministically without
waiting for real time. Timestamp formatting is centralized in `src/clock.js`.

The browser client keeps the bearer token in module memory only. This avoids
leaving a reusable token persistently in `localStorage`. Memory storage does not
protect against an active XSS attack—script running in the page can still use
the token—but it limits persistence and clears the session on reload or in a
new tab. `localStorage` survives reloads and browser restarts, which is more
convenient, but any script running in the origin can read and exfiltrate that
persisted token. An HttpOnly, Secure, SameSite cookie would better protect
credentials from JavaScript, but this bearer-header API does not use one.
Checkout hold details use `sessionStorage` separately; credentials are never
written to browser storage.
