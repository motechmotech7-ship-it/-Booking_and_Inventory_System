# Project Milestones

The project is built in small, reviewable phases:

1. **Domain foundation:** define errors and IDs; implement inventory booking,
   cancellation, and stock validation.
2. **Waitlist:** support FIFO join, leave, duplicate prevention, and automatic
   promotion when a cancellation releases stock.
3. **Tests:** verify domain rules and edge cases with Node's built-in test runner.
4. **Performance:** compare `Array.find` and `Map.get` for booking lookup.
5. **Demo and health server:** demonstrate the booking flow and provide
   `GET /health`.
6. **Review and wrap-up:** document run commands and verify the project.

The detailed AI-assisted work log is in [ai-log.md](./ai-log.md).

## Refund policy

An attendee who cancels a paid booking at least seven days before the event
starts receives 80% of the booking amount; exactly seven days qualifies.
Cancellations with less than seven days remaining, including after the event
starts, receive no refund. Refunds are calculated in integer cents and rounded
to the nearest cent, with half-cent ties rounded up. Cancelling an unpaid hold
releases the seats without creating a refund.

The booking state transition, seat release, and (for paid bookings) refund
record are committed in one SQLite transaction. Repeated or simultaneous
cancellations therefore release seats and record a refund at most once.
Event starts are stored as ISO-8601 datetimes with an explicit UTC offset.

## Ticket waitlist offers

When seats are released, the oldest queued party for that ticket tier receives
an offer if the full requested party size fits. The offer reserves those seats
and lasts one minute. Acceptance converts it to a standard 15-minute checkout
hold; declining or expiring it releases the seats and passes the offer to the
next FIFO entry. If the oldest party does not fit the currently free seats, it
keeps its place and later entries are not skipped. Expiry is enforced whenever
ticketing operations are made, and a stoppable `setInterval` job also sweeps
unpaid holds on a one-second interval. The sweep uses the injected clock,
transitions each expired hold once, releases its seats transactionally, and
offers the released seats to the waitlist when possible.
