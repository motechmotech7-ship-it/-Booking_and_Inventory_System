import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeClock } from '../src/clock.js';
import {
  calculateRefundCents,
  REFUND_THRESHOLD_MS,
  validateEventStartAt,
} from '../src/domain/refundPolicy.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createTicketingService } from '../src/service/ticketingService.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('refund policy validates explicit-offset event starts and rounds 80% half-up', () => {
  const start = Date.parse('2027-01-08T12:00:00Z');
  assert.equal(validateEventStartAt('2027-01-08T13:00:00+01:00'), start);
  assert.throws(() => validateEventStartAt('2027-01-08T12:00:00'), {
    code: 'INVALID_ARGUMENT',
  });
  assert.equal(calculateRefundCents(101, start, start - 7 * DAY_MS), 81);
});

test('refund boundary is inclusive at seven days and zero immediately inside it', async (t) => {
  const base = Date.parse('2027-01-01T12:00:00Z');
  const cases = [
    { name: 'exactly seven days', now: base, start: base + REFUND_THRESHOLD_MS, expected: 800 },
    { name: 'one second before threshold', now: base - 1000, start: base + REFUND_THRESHOLD_MS, expected: 800 },
    { name: 'one second after threshold', now: base + 1000, start: base + REFUND_THRESHOLD_MS, expected: 0 },
    { name: 'event already started', now: base, start: base - 1000, expected: 0 },
  ];

  for (const { name, now, start, expected } of cases) {
    await t.test(name, async () => {
      const fixture = await createPaidBooking(now, start, 1000);
      try {
        const cancellation = await fixture.service.cancelBooking(fixture.booking.id);
        assert.equal(cancellation.refund.amount, expected);
        assert.equal(cancellation.booking.status, 'cancelled');
      } finally {
        fixture.repositories.close();
      }
    });
  }
});

test('repeated and concurrent cancellation release seats and refund exactly once', async (t) => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  const fixture = await createPaidBooking(now, now + 8 * DAY_MS, 1001);

  t.after(() => fixture.repositories.close());
  const { booking, repositories, service, tier } = fixture;

  const [first, second] = await Promise.allSettled([
    service.cancelBooking(booking.id),
    service.cancelBooking(booking.id),
  ]);
  assert.equal([first, second].filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal([first, second].filter((result) => result.status === 'rejected').length, 1);
  const rejected = [first, second].find((result) => result.status === 'rejected');
  assert.equal(rejected.reason.code, 'BOOKING_ALREADY_CANCELLED');

  const savedTier = await repositories.ticketTiers.findById(tier.id);
  const savedRefund = await repositories.bookings.findRefundByBookingId(booking.id);
  assert.equal(savedTier.remaining, tier.quantity);
  assert.equal(savedRefund.amount, 801);
  assert.equal((await repositories.bookings.list()).filter((item) => item.id === booking.id).length, 1);

  await assert.rejects(() => service.cancelBooking(booking.id), {
    code: 'BOOKING_ALREADY_CANCELLED',
  });
  assert.equal((await repositories.ticketTiers.findById(tier.id)).remaining, tier.quantity);
  assert.equal((await repositories.bookings.findRefundByBookingId(booking.id)).amount, 801);
});

test('cancelling an unpaid hold releases seats without creating a refund', async (t) => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  const fixture = await createPaidBooking(now, now + 8 * DAY_MS, 1000, false);
  t.after(() => fixture.repositories.close());

  const cancellation = await fixture.service.cancelBooking(fixture.booking.id);
  assert.equal(cancellation.refund, null);
  assert.equal((await fixture.repositories.ticketTiers.findById(fixture.tier.id)).remaining, 2);
});

async function createPaidBooking(now, eventStart, amount, pay = true) {
  const repositories = createSqliteRepositories(':memory:');
  const clock = createFakeClock(now);
  const event = await repositories.events.save({
    id: 'refund-event',
    title: 'Refund event',
    venue: 'Hall',
    city: 'London',
    date: new Date(eventStart).toISOString().slice(0, 10),
    startAt: new Date(eventStart).toISOString(),
    price: amount,
    status: 'published',
  });
  const tier = await repositories.ticketTiers.save({
    id: 'refund-tier',
    eventId: event.id,
    name: 'General',
    price: amount,
    quantity: 2,
    remaining: 2,
  });
  const service = createTicketingService(repositories, { clock });
  const booking = await service.bookTickets(event.id, {
    attendeeId: 'refund-attendee',
    ticketTierId: tier.id,
    quantity: 1,
  });
  if (pay) {
    await service.payBooking(booking.id, {
      amount,
      card: '4242424242424242',
    });
  }
  return { booking, repositories, service, tier };
}
