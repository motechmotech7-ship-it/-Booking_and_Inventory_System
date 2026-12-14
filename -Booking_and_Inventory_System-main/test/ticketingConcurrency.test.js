import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createTicketingService } from '../src/service/ticketingService.js';

test('only one of 50 simultaneous bookings can claim the final ticket', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ticketing-concurrency-'));
  const repositories = createSqliteRepositories(join(directory, 'ticketing.sqlite'));

  try {
    const event = await repositories.events.save({
      id: 'event-1',
      title: 'Concurrency Test',
      venue: 'Hall',
      city: 'London',
      date: '2026-12-20',
      price: 5000,
      status: 'published',
    });
    const tier = await repositories.ticketTiers.save({
      id: 'tier-1',
      eventId: event.id,
      name: 'Final ticket',
      price: 5000,
      quantity: 1,
      remaining: 1,
    });
    const service = createTicketingService(repositories);

    const attempts = await Promise.allSettled(
      Array.from({ length: 50 }, (_, index) => service.bookTickets(event.id, {
        attendeeId: `attendee-${index}`,
        ticketTierId: tier.id,
        quantity: 1,
      })),
    );
    const successfulBookings = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const rejectedBookings = attempts.filter((attempt) => attempt.status === 'rejected');

    assert.equal(
      successfulBookings.length,
      1,
      `expected exactly one booking for the final ticket, but ${successfulBookings.length} bookings succeeded`,
    );
    assert.equal(rejectedBookings.length, 49);
    assert.ok(rejectedBookings.every((attempt) => attempt.reason.code === 'SOLD_OUT'));
  } finally {
    repositories.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
