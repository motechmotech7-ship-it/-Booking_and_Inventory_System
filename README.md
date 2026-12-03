# Booking and Inventory System

A Node.js booking and inventory demo with stock management, booking cancellation,
and automatic FIFO waitlist promotion. The project uses ES modules and Node
built-ins only.

## Requirements

- Node.js v22.13.0 or newer

## Run

From the project directory:

```powershell
npm test
npm run demo
npm run benchmark
```

Start the health server (default port 3000):

```powershell
npm start
```

In another terminal, check the server:

```powershell
npm run check-health
```

For a different port, set `PORT` in both terminals. In the server terminal:

```powershell
$env:PORT = "3001"
npm start
```

In the health-check terminal:

```powershell
$env:PORT = "3001"
npm run check-health
```

The health endpoint is `GET http://localhost:3000/health` by default and returns
`{"status":"ok"}`. When using the custom-port example above, use
`http://localhost:3001/health`. The `PORT` environment variable is optional;
the default is `3000`.

## Project layout

- `src/domain/` — business rules for inventory, booking IDs, errors, and the waitlist
- `src/server.js` — HTTP health endpoint
- `scripts/` — demo, lookup benchmark, and health-check commands
- `test/` — Node's built-in test suite
- `docs/` — milestones, user stories, and the AI build log

Local secrets belong in `.env`, which is ignored by Git.
