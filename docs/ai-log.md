# AI Log: DAS 2026 Capstone Project

This file records every AI prompt we used, in the order we used it, and what we did with the result.
Each build below maps to one branch (`build-1`, `build-2`, ... `build-N`) cut from `main`.

> How to use: copy a prompt, paste it into your AI assistant, then fill in the **Result / What we changed** line.
> Never paste secrets or the contents of `.env` into a prompt.

---

## Step 0: Environment setup

**Goal:** Get the repo running on your machine.

```bash
node --version            # must print v22.13.0 or higher
git clone https://github.com/dejibimbolaAyo/das-2026-capstone-project.git
cd das-2026-capstone-project
npm install
npm run demo
npm run benchmark
```

**Prompt 0.1 (only if something fails)**
```
I'm setting up a Node.js project. I ran <command> and got this error:
<paste exact error>
My OS is <Windows/macOS/Linux> and `node --version` prints <version>.
The project needs Node v22.13.0 or higher and uses ES modules.
Explain the cause in two sentences, then give me the exact commands to fix it.
```

Common errors this prompt covers:
| Error | Likely cause |
|---|---|
| `command not found: node` | Node isn't installed or isn't on PATH |
| `SyntaxError: Cannot use import statement` | Missing `"type": "module"` in `package.json`, or Node is too old |
| `Cannot find module` | `npm install` not run, or you're in the wrong folder (check with `pwd`, then `cd`) |

**Result / What we changed:**

---

## Step 1: Understand the codebase (`build-1`)

**Branch:**
```bash
git checkout main
git checkout -b build-1
```

**Prompt 1.1: Map the project**
```
Here is my project structure:
- src/domain/errors.js, ids.js, inventory.js, waitlistQueue.js
- scripts/demo.js, scripts/benchmark-lookup.js
- docs/ (milestones and user stories)

Rules: src/domain holds plain business rules only (no I/O, no HTTP);
scripts/ holds things we run by hand; docs/ holds milestones and user stories.

I'll paste each file below. For each one, tell me in 2-3 sentences what it does,
what it exports, and which other files depend on it. Then draw a short text map
of how they connect.

<paste files one at a time>
```

**Prompt 1.2: Explain the SOLD_OUT flow**
```
Walk me through what happens in src/domain/inventory.js when someone tries to
book an item that has no stock left. Where is the SOLD_OUT error created
(src/domain/errors.js), who catches it, and what should the user see?
Use a concrete example with real values.
```

**Result / What we changed:**

---

## Step 2: Domain rules (`build-2`)

**Branch:**
```bash
git checkout main
git checkout -b build-2
```

**Prompt 2.1: Inventory rules**
```
Review src/domain/inventory.js. List every business rule it enforces
(for example: stock cannot go below zero, booking reduces stock, cancelling
restores stock). Then list rules that are missing or unclear.
Do not rewrite the file yet; just give me the rule list as a table.
```

**Prompt 2.2: Add or fix a rule**
```
In src/domain/inventory.js, implement this rule: <describe rule>.
Constraints:
- Pure functions only: no file access, no HTTP, no console output
- Throw the matching error from src/domain/errors.js (e.g. SOLD_OUT)
- Use ES module syntax
- Keep the existing function names and exports
Show only the changed code and explain each change in one line.
```

**Prompt 2.3: Waitlist queue**
```
Review src/domain/waitlistQueue.js. Explain how people join the waitlist,
how the next person is promoted when stock is released, and whether the
order is first-in-first-out. Point out any bug or edge case
(empty queue, duplicate joins, cancelling while waiting).
Then suggest the smallest fix for each issue.
```

**Prompt 2.4: IDs**
```
Review src/domain/ids.js. Are IDs unique and predictable enough for
bookings and waitlist entries? Suggest an improvement only if there is a real
problem, and keep it free of I/O.
```

**Result / What we changed:**

---

## Step 3: Tests with `node:test`

**Prompt 3.1: Write tests**
```
Write tests using Node's built-in test runner (node:test and node:assert)
for src/domain/inventory.js. Cover:
1. Successful booking reduces stock
2. Booking when stock is 0 throws SOLD_OUT
3. Cancelling restores stock
4. Edge cases: negative quantity, unknown item
Put them in test/inventory.test.js, ES module syntax, and tell me the exact
command to run them (npm test script for package.json).
```

**Prompt 3.2: Waitlist tests**
```
Write node:test tests for src/domain/waitlistQueue.js covering: join, FIFO
promotion, empty queue, duplicate join, and leaving the queue.
```

**Prompt 3.3: Failing test**
```
This node:test test fails:
<paste test and output>
Explain why it fails, whether the bug is in the test or in the code,
and show the fix.
```

**Result / What we changed:**

---

## Step 4: Performance with `Array.find` vs `Map.get`

**Prompt 4.1: Understand the benchmark**
```
Explain scripts/benchmark-lookup.js line by line. It compares Array.find with
Map.get when looking up BOOKINGS by ID. What does it measure, and why is
Map.get expected to be faster as the data grows? Explain Big-O in plain words.
```

**Prompt 4.2: Apply the result**
```
Based on this benchmark output:
<paste output of npm run benchmark>
Should we store BOOKINGS in a Map instead of an array? Show the change in
src/domain/inventory.js with the smallest possible diff, and explain any
trade-offs (ordering, iteration, JSON serialization).
```

**Result / What we changed:**

---

## Step 5: Demo script

**Prompt 5.1: Improve the demo**
```
Review scripts/demo.js. Update it so that npm run demo shows this story
in readable console output:
1. Create inventory with 2 items
2. Book both successfully
3. A third booking fails with SOLD_OUT
4. The user joins the waitlist
5. A cancellation promotes the waitlisted user
Keep all business logic in src/domain; the script only calls it and prints.
```

**Result / What we changed:**

---

## Step 6: HTTP `/health` endpoint, `async/await` and `fetch`

**Prompt 6.1: Health endpoint**
```
Add a minimal HTTP server using only Node built-ins (node:http) with a
GET /health endpoint returning JSON { "status": "ok" }.
Place it outside src/domain (e.g. src/server.js) because the domain layer must
not contain HTTP. Read the port from process.env.PORT with a default of 3000.
Add an npm script "start".
```

**Prompt 6.2: Call it with fetch**
```
Write a script scripts/check-health.js using async/await and the built-in
fetch to call http://localhost:3000/health, print the result, and exit
with code 1 if the request fails. Include try/catch error handling.
```

**Prompt 6.3: Environment variables**
```
Show me how to load a .env file in Node 22 without installing a package
(node --env-file). Remind me to add .env to .gitignore.
```

**Result / What we changed:**

---

## Step 7: Review, merge, and next builds (`build-N`)

**Prompt 7.1: Pre-merge review**
```
Act as a code reviewer. Here is my diff for this build:
<paste git diff>
Check for: breaking the "no I/O in src/domain" rule, missing tests,
unclear names, unhandled errors, and leftover debug code.
Give me a prioritized list: must fix, should fix, nice to have.
```

**Prompt 7.2: Commit message**
```
Write a concise commit message (imperative mood, under 72 characters for the
subject, plus a short body) for this change: <describe change>.
```

**Git flow for each build:**
```bash
git add .
git commit -m "<message>"
git push -u origin build-N
# open a pull request into main, get a teammate review, then merge
git checkout main
git pull
git checkout -b build-N+1
```

**Result / What we changed:**

---

## Entry template (copy for every new prompt)

```
### <date> | Build <N> | <short title>

**What I asked:**
<the exact prompt you sent>

**What came back:**
<short summary of the AI's answer or code>

**What was wrong with it (or "nothing") and what I changed:**
<your own review: the bug or bad assumption, how you found it, how you fixed it,
and what you told the AI about why it was wrong>

**How I verified it:** <npm run demo / npm test / manual steps>
```

---

## Rules for honest AI use in this project

1. Log every meaningful prompt, including the ones that failed.
2. Never accept code you can't explain; ask the AI to explain it first.
3. Always run `npm test`, `npm run demo` and `npm run benchmark` after applying AI suggestions.
4. Keep secrets out of prompts and out of git (`.env` stays ignored).
5. Each teammate logs their own prompts under their own name.

---

## Master Build Prompt (due process)

Paste this once at the start of your AI session. It makes the AI build the app in gated phases, one branch per build, with tests and a log entry before anything is merged.

```
ROLE
You are a senior Node.js engineer pairing with a student team on a capstone
project. Follow due process: work in small, reviewable phases, and STOP at the
end of each phase and wait for me to reply "approved" before starting the next.

PROJECT
Repo: das-2026-capstone-project (Node v22.13.0+, ES modules, no framework).
App: a booking and inventory system with a waitlist.
- Items have limited stock. Booking reduces stock.
- If stock is 0, booking fails with the SOLD_OUT error.
- People can join a first-in-first-out waitlist; when stock is released
  (cancellation), the next person on the waitlist is promoted automatically.
- Bookings are looked up by ID, and the lookup must be fast (use Map, not Array.find).
- A GET /health endpoint reports that the server is alive.

ARCHITECTURE RULES (never break these)
- src/domain/  = plain business rules only. No I/O, no HTTP, no console.log.
  Files: errors.js, ids.js, inventory.js, waitlistQueue.js
- scripts/     = things run by hand: demo.js, benchmark-lookup.js
- docs/        = milestones, user stories, and ai-log.md
- Secrets live in .env, which is git-ignored. Never print or commit it.
- Use only Node built-ins (node:test, node:assert, node:http, fetch) unless I approve a package.

DUE PROCESS: PHASES
Phase 0: Read and plan
  - Read docs/ (milestones and user stories) and every file in src/ and scripts/.
  - Reply with: a summary of what exists, a list of user stories to implement,
    risks, and a numbered build plan (build-1 ... build-N).
  - Write no code. STOP.

Phase 1: build-1 (domain foundation)
  - Branch: git checkout main && git checkout -b build-1
  - Implement/fix errors.js, ids.js, inventory.js (book, cancel, stock rules).
  - Show every changed file in full, then a one-line explanation per change.
  - STOP.

Phase 2: build-2 (waitlist)
  - Branch from main after build-1 is merged: build-2
  - Implement waitlistQueue.js: join, leave, FIFO promotion on release,
    no duplicate joins, safe on empty queue.
  - Integrate with inventory so a cancellation promotes the next person.
  - STOP.

Phase 3: tests
  - Write node:test tests in test/ for every rule and edge case above.
  - Add "test": "node --test" to package.json.
  - Run them and paste the real output. Fix failures; never delete a
    failing test to make it pass. STOP.

Phase 4: performance
  - Store BOOKINGS in a Map. Update scripts/benchmark-lookup.js to compare
    Array.find vs Map.get at several sizes.
  - Paste the real npm run benchmark output and explain it in plain words. STOP.

Phase 5: demo and server
  - scripts/demo.js tells the full story: book, SOLD_OUT, join waitlist,
    cancel, promotion. Logic stays in src/domain; the script only calls and prints.
  - Add src/server.js (node:http) with GET /health returning {"status":"ok"},
    port from process.env.PORT (default 3000), and a "start" npm script.
  - Add scripts/check-health.js using async/await and fetch. STOP.

Phase 6: review and wrap-up
  - Review the full diff against the architecture rules and my user stories.
  - Output: must-fix / should-fix / nice-to-have list, a final README run
    guide, and confirmation that npm test, npm run demo, npm run benchmark
    and npm start all work.

AFTER EVERY PHASE (mandatory)
1. Run the relevant commands and paste the real output; never claim something
   works without running it.
2. Give me a ready-to-paste entry for docs/ai-log.md using this format:
   ### <date>: <build-N>: <title>
   Prompt / AI output summary / What we accepted, changed, rejected and why / Verified by
3. Give me the git commands and a commit message (imperative, under 72 chars).
4. List anything you are unsure about or assumed.
5. Ask for "approved" before continuing.

IF SOMETHING FAILS
Stop, show the exact error, explain the cause in two sentences, propose the
smallest fix, and wait for my go-ahead. Known issues: "command not found: node"
(install Node 22.13+), "Cannot use import statement" (set "type": "module"),
"Cannot find module" (run npm install, check you are in the project root).

Start with Phase 0 now.
```

### 2026-12-03: build-1: Domain foundation
**Prompt:** Implement the domain foundation: errors, ID generation, inventory booking, cancellation, and stock rules.

**AI output (summary):** Added domain error codes and a shared error type, UUID generation with Node's built-in crypto module, and inventory operations for booking and cancellation. Inventory validates its initial items and uses a Map for booking lookup.

**What we accepted / changed / rejected, and why:** Accepted the domain implementation. Booking consumes one unit; cancellation restores it. Invalid arguments, missing items/bookings, sold-out stock, and repeated cancellations produce explicit domain errors. No external packages or I/O were added.

**Verified by:** Node smoke checks passed for booking, sold-out behavior, cancellation, restored stock, missing items, repeated cancellation, and invalid stock.

### 2026-12-03: build-2: FIFO waitlist promotion
**Prompt:** Implement waitlist join, leave, FIFO promotion on release, duplicate-join prevention, empty-queue handling, and integrate promotion with inventory cancellation.

**AI output (summary):** Added a per-item FIFO waitlist queue. Inventory exposes waitlist join/leave operations and creates an active booking for the next person when a cancellation releases stock.

**What we accepted / changed / rejected, and why:** Accepted the queue and integration. Duplicate joins for the same item return false; leaving a non-member returns false; promoting an empty queue returns null. A cancellation result carries the promoted booking or null.

**Verified by:** Node smoke checks passed for FIFO order, duplicate joins, leaving, empty queues, successive cancellation promotion, and sold-out behavior. Both changed domain modules passed `node --check`.

### 2026-12-03: build-3: Domain and waitlist tests
**Prompt:** Add `node:test` coverage for inventory, waitlist, and the specified edge cases; set `npm test` to `node --test` and run the tests.

**AI output (summary):** Added tests for booking and cancellation rules, inventory validation, FIFO queue operations, and promotion integration. Updated the package test script to use Node's built-in test runner.

**What we accepted / changed / rejected, and why:** Accepted the tests and test script. Tests use Node built-ins only and verify error codes and resulting stock/queue behavior.

**Verified by:** `npm test` passed all 14 tests (0 failures) on Node v24.21.0.

### 2026-12-03: build-4: Booking lookup benchmark
**Prompt:** Ensure bookings are stored in a Map and compare `Array.find` with `Map.get` at several data sizes. Run `npm run benchmark` and explain the measured results.

**AI output (summary):** Booking records are stored in a Map keyed by booking ID. Added a Node built-in benchmark for array and map lookup at several sizes and an npm benchmark script.

**What we accepted / changed / rejected, and why:** Accepted the benchmark and script. The benchmark searches for the last array entry to measure a full `Array.find` scan, validates both lookup results, and reports median timings across repeated runs.

**Verified by:** `npm run benchmark` completed on Node v24.21.0:
```text
Lookup benchmark (median microseconds per lookup; target is last in array)
size	lookups	Array.find	Map.get	Map speedup
100	5000	5.833 µs	0.038 µs	152.6x
1000	500	25.873 µs	0.036 µs	714.7x
10000	100	563.049 µs	0.058 µs	9707.7x
50000	100	3553.034 µs	0.055 µs	64600.6x
```

### 2026-12-03: build-5: Demo and health server
**Prompt:** Add a demo for booking, SOLD_OUT, waitlist join, cancellation, and promotion. Add a built-in HTTP server with GET /health, a start script, and an async fetch health-check script.

**AI output (summary):** Added a demo that calls the domain API, a Node HTTP server returning JSON health status, and a fetch-based health-check script. Added npm scripts for demo, start, and check-health.

**What we accepted / changed / rejected, and why:** Accepted the built-in-only implementation. The server also returns clear 404/405 responses for unsupported paths/methods, validates the configured port, and can be imported without starting the listener.

**Verified by:** `npm run demo` showed successful bookings, the expected SOLD_OUT error, waitlist join, cancellation, and promotion. `npm start` listened on port 38147; GET /health returned HTTP 200 with `{"status":"ok"}`, POST /health returned 405, and an unknown route returned 404. `npm run check-health` printed `{"status":"ok"}`. `npm test` passed all 14 tests. `npm run benchmark` also completed successfully.

### 2026-12-03: build-6: Final review and run guide
**Prompt:** Review the full project against its user stories and architecture rules. Add a README run guide and verify tests, demo, benchmark, and server start.

**AI output (summary):** Added a README with setup/run commands, ignored the local `.env`, added HTTP endpoint tests, and documented milestones and user stories derived from the master prompt. Moved the existing AI log into `docs/` to match the required layout. Reviewing all project files confirmed the domain is separate from the server and scripts, booking lookup is Map-based, and only Node built-ins are used.

**What we accepted / changed / rejected, and why:** Added the missing README and `.env` ignore rule. Added automated checks for the health route and its 404/405 responses. The initial workspace did not include milestones or user-story documents; the user stories were derived from the master prompt and no requirements were invented for missing documents.

**Verified by:** `npm test` passed all 15 tests; `npm run demo` completed the booking/SOLD_OUT/waitlist/promotion story; `npm run benchmark` completed for all four sizes; `npm start` listened on port 38148 and GET /health returned HTTP 200 with `{"status":"ok"}`; `npm run check-health` printed `{"status":"ok"}`. `git check-ignore .env` confirmed the local environment file is ignored.

### 2026-12-06 | Build 1 | Booking refuses when seats run short

**What I asked:**
"Fix inventory.js so booking is refused when seats left is less than the requested
quantity; throw SOLD_OUT; keep src/domain free of I/O."

**What came back:**
A `book()` method that checked `seatsLeft > 0` and subtracted the quantity.

**What was wrong with it and what I changed:**
It allowed booking 2 seats when only 1 was left, because it checked `> 0` instead
of `>= quantity`. I changed the check and told the AI why. The demo now refuses
Bayo's request.

**How I verified it:** Ran `npm run demo`; Bayo's request for 2 of 1 prints `SOLD_OUT`.

### 2026-12-13 | Build 9 | Signed ticket payload and Naira display

**What I asked:**
"Build every missing prompt" and use Nigerian Naira for the checkout display.

**What came back:**
A signed ticket payload module using HMAC-SHA256, paid-ticket payloads in the ticket API, an atomic SQLite check-in transaction, and staff scanner UI/API changes that accept `qrPayload`. Added first-check-in timestamp storage and Naira formatting.

**What was wrong with it (or "nothing") and what I changed:**
The existing staff scanner accepted a raw booking ID. It was changed to verify a signed payload, event match, expiry, and ticket state before check-in. The UI now displays the signed payload for paid tickets, and cancelled/refunded/repeated scans are rejected.

**How I verified it:** `npm test` passed 76 tests; signed-payload tests passed tampering and expiry checks; authorization tests passed role, ownership, wrong-event, successful, and repeated-scan cases.
