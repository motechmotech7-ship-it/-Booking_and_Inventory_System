import test from 'node:test';
import assert from 'node:assert/strict';
import './authTestEnv.js';
import { createFakeClock, timestampToISOString } from '../src/clock.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createAuthService } from '../src/security/auth.js';
import { createTicketingService } from '../src/service/ticketingService.js';

test('fake clock advances booking hold timestamps and auth token expiry', async () => {
  const start = Date.UTC(2026, 0, 1, 12);
  const clock = createFakeClock(start);
  const repositories = createSqliteRepositories(':memory:');

  try {
    const event = await repositories.events.save({
      id: 'clock-event',
      title: 'Clock controlled event',
      venue: 'Hall',
      city: 'London',
      date: '2027-01-01',
      price: 2500,
      status: 'published',
    });
    const tier = await repositories.ticketTiers.save({
      id: 'clock-tier',
      eventId: event.id,
      name: 'General',
      price: 2500,
      quantity: 3,
      remaining: 3,
    });
    const ticketing = createTicketingService(repositories, { clock });
    const firstBooking = await ticketing.bookTickets(event.id, {
      attendeeId: 'clock-attendee',
      ticketTierId: tier.id,
      quantity: 1,
    });
    assert.equal(firstBooking.expiresAt, timestampToISOString(start + 15 * 60 * 1000));

    clock.advance(15 * 60 * 1000);
    const secondBooking = await ticketing.bookTickets(event.id, {
      attendeeId: 'clock-attendee',
      ticketTierId: tier.id,
      quantity: 1,
    });
    assert.equal(secondBooking.expiresAt, timestampToISOString(start + 30 * 60 * 1000));

    const auth = createAuthService(repositories.users, process.env.AUTH_SECRET, { clock });
    const account = await auth.signup({
      email: 'clock@example.test',
      password: 'a sufficiently long password',
    });
    const claimsPart = account.token.split('.')[0];
    const claims = JSON.parse(Buffer.from(claimsPart, 'base64url').toString('utf8'));
    assert.equal(claims.iat, Math.floor(clock.now() / 1000));

    clock.advance(60 * 60 * 1000);
    assert.throws(() => auth.verifyToken(account.token), {
      code: 'AUTHENTICATION_REQUIRED',
    });
  } finally {
    repositories.close();
  }
});

test('fake clock rejects invalid initial timestamps and advances', () => {
  assert.throws(() => createFakeClock(Number.NaN), /safe integer/);
  const clock = createFakeClock(10);
  assert.throws(() => clock.advance(-1), /non-negative/);
  assert.equal(clock.advance(5), 15);
});
