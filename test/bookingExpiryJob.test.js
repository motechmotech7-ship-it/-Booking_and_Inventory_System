import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeClock } from '../src/clock.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createTicketingService } from '../src/service/ticketingService.js';
import { startBookingExpiryJob } from '../src/service/bookingExpiryJob.js';

test('scheduled expiry releases an unpaid hold once and offers the seats to the waitlist', async (t) => {
  const start = Date.parse('2027-01-01T12:00:00Z');
  const clock = createFakeClock(start);
  const repositories = createSqliteRepositories(':memory:');
  t.after(() => repositories.close());
  await repositories.events.save({
    id: 'expiry-event',
    title: 'Expiry event',
    venue: 'Hall',
    city: 'London',
    date: '2027-02-01',
    startAt: '2027-02-01T12:00:00Z',
    price: 2500,
    status: 'published',
  });
  const tier = await repositories.ticketTiers.save({
    id: 'expiry-tier',
    eventId: 'expiry-event',
    name: 'General',
    price: 2500,
    quantity: 1,
    remaining: 1,
  });
  const service = createTicketingService(repositories, { clock });
  const heldBooking = await service.bookTickets('expiry-event', {
    attendeeId: 'initial-buyer',
    ticketTierId: tier.id,
    quantity: 1,
  });
  await service.joinWaitlist('expiry-event', {
    attendeeId: 'waiting-buyer',
    ticketTierId: tier.id,
    quantity: 1,
  });

  let intervalCallback;
  let clearedInterval;
  const errors = [];
  const job = startBookingExpiryJob(service, {
    clock,
    intervalMs: 100,
    setIntervalFn(callback, intervalMs) {
      assert.equal(intervalMs, 100);
      intervalCallback = callback;
      return 'fake-interval';
    },
    clearIntervalFn(handle) {
      clearedInterval = handle;
    },
    onError(error) {
      errors.push(error);
    },
  });
  t.after(() => job.stop());

  clock.advance(Date.parse(heldBooking.expiresAt) - clock.now());
  const firstRun = await intervalCallback();
  const secondRun = await intervalCallback();
  assert.deepEqual(firstRun, undefined);
  assert.deepEqual(secondRun, undefined);
  assert.deepEqual(errors, []);

  assert.equal((await repositories.bookings.findById(heldBooking.id)).status, 'expired');
  assert.equal((await repositories.ticketTiers.findById(tier.id)).remaining, 0);
  const [offer] = await repositories.bookings.list((booking) => booking.status === 'waitlist_offered');
  assert.equal(offer.attendeeId, 'waiting-buyer');
  assert.equal(offer.quantity, 1);

  job.stop();
  assert.equal(clearedInterval, 'fake-interval');
  await intervalCallback();
  assert.equal((await repositories.bookings.findById(heldBooking.id)).status, 'expired');
  assert.equal((await repositories.ticketTiers.findById(tier.id)).remaining, 0);
  assert.equal((await repositories.bookings.list((booking) => booking.status === 'waitlist_offered')).length, 1);
});
