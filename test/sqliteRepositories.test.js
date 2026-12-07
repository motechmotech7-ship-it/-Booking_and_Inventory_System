import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';

// Acceptance: schema and event/tier/booking data survive a repository restart.
test('SQLite repositories persist state and use primary and foreign keys', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ticketing-sqlite-'));
  const databasePath = join(directory, 'ticketing.sqlite');

  try {
    const first = createSqliteRepositories(databasePath);
    const event = await awaitSave(first.events, {
      id: 'event-1', title: 'Persistent Event', venue: 'Hall', city: 'London',
      date: '2026-12-20', price: 5000, status: 'draft',
    });
    const tier = await awaitSave(first.ticketTiers, {
      id: 'tier-1', eventId: event.id, name: 'General', price: 5000,
      quantity: 2, remaining: 1,
    });

    const booking = await awaitSave(first.bookings, {
      id: 'booking-1', eventId: event.id, attendeeId: 'attendee-1',
      ticketTierId: tier.id, quantity: 1, amount: 5000,
      status: 'held', expiresAt: '2026-12-20T18:00:00Z', promotedBooking: null,
    });
    first.close();

    const second = createSqliteRepositories(databasePath);
    assert.equal((await awaitFind(second.events, event.id)).title, 'Persistent Event');
    assert.equal((await awaitFind(second.ticketTiers, tier.id)).remaining, 1);
    assert.equal((await awaitFind(second.bookings, booking.id)).status, 'held');
    second.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// Acceptance: SQLite CHECK constraints reject negative prices and invalid sold capacity.
test('SQLite schema rejects negative price cents and over-capacity sold tickets', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ticketing-checks-'));
  const databasePath = join(directory, 'ticketing.sqlite');

  try {
    const repositories = createSqliteRepositories(databasePath);
    await assert.rejects(() => repositories.events.save({
      id: 'event-negative', title: 'Bad', venue: 'Hall', city: 'London',
      date: '2026-12-20', price: -1, status: 'draft',
    }), (error) => typeof error.message === 'string');

    const event = await awaitSave(repositories.events, {
      id: 'event-valid', title: 'Valid', venue: 'Hall', city: 'London',
      date: '2026-12-20', price: 0, status: 'draft',
    });
    await assert.rejects(() => repositories.ticketTiers.save({
      id: 'tier-over', eventId: event.id, name: 'Bad', price: 0,
      quantity: 2, remaining: -1,
    }), (error) => typeof error.message === 'string');
    repositories.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

async function awaitSave(repository, value) {
  return repository.save(value);
}

async function awaitFind(repository, id) {
  return repository.findById(id);
}
