import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeClock } from '../src/clock.js';
import { SOLD_OUT } from '../src/domain/errors.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import {
  createTicketingService,
  WAITLIST_OFFER_DURATION_MS,
} from '../src/service/ticketingService.js';

const START = Date.parse('2027-01-01T12:00:00Z');

test('cancellation offers seats to the FIFO attendee and acceptance reserves the offer', async (t) => {
  const fixture = await setupWaitlist(1);
  t.after(() => fixture.repositories.close());
  const { initialBooking, service, tier } = fixture;
  const first = await service.joinWaitlist('waitlist-event', {
    attendeeId: 'waiter-first',
    ticketTierId: tier.id,
    quantity: 1,
  });
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'waiter-second',
    ticketTierId: tier.id,
    quantity: 1,
  });

  await service.cancelBooking(initialBooking.id);
  const offer = (await service.getTickets('waiter-first'))[0];
  assert.equal(offer.status, 'waitlist_offered');
  assert.equal(offer.expiresAt, new Date(START + WAITLIST_OFFER_DURATION_MS).toISOString());
  assert.equal((await service.getTickets('waiter-second')).length, 0);
  assert.equal((await fixture.repositories.ticketTiers.findById(tier.id)).remaining, 0);

  await assert.rejects(() => service.bookTickets('waitlist-event', {
    attendeeId: 'outsider',
    ticketTierId: tier.id,
    quantity: 1,
  }), { code: SOLD_OUT });

  const accepted = await service.acceptWaitlistOffer(offer.bookingId, 'waiter-first');
  assert.equal(accepted.status, 'held');
  assert.equal(accepted.expiresAt, new Date(START + 15 * 60 * 1000).toISOString());
  assert.equal(first.position, 0);
  assert.equal((await fixture.repositories.ticketTiers.findById(tier.id)).remaining, 0);
});

test('expired offer passes FIFO seats to the next attendee', async (t) => {
  const fixture = await setupWaitlist(1);
  t.after(() => fixture.repositories.close());
  const { clock, initialBooking, service, tier } = fixture;
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'expired-waiter',
    ticketTierId: tier.id,
    quantity: 1,
  });
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'next-waiter',
    ticketTierId: tier.id,
    quantity: 1,
  });

  await service.cancelBooking(initialBooking.id);
  const expiredOffer = (await service.getTickets('expired-waiter'))[0];
  clock.advance(WAITLIST_OFFER_DURATION_MS + 1);
  const nextOffer = (await service.getTickets('next-waiter'))[0];

  assert.equal((await service.getTickets('expired-waiter'))[0].status, 'expired');
  assert.equal(nextOffer.status, 'waitlist_offered');
  assert.equal(nextOffer.ticketTierId, tier.id);
  assert.equal((await fixture.repositories.ticketTiers.findById(tier.id)).remaining, 0);
  await assert.rejects(() => service.acceptWaitlistOffer(expiredOffer.bookingId, 'expired-waiter'), {
    code: 'WAITLIST_OFFER_EXPIRED',
  });
});

test('declining an offer passes seats to the next attendee', async (t) => {
  const fixture = await setupWaitlist(1);
  t.after(() => fixture.repositories.close());
  const { initialBooking, service, tier } = fixture;
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'declining-waiter',
    ticketTierId: tier.id,
    quantity: 1,
  });
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'next-waiter',
    ticketTierId: tier.id,
    quantity: 1,
  });

  await service.cancelBooking(initialBooking.id);
  const offer = (await service.getTickets('declining-waiter'))[0];
  const declined = await service.declineWaitlistOffer(offer.bookingId, 'declining-waiter');

  assert.equal(declined.status, 'declined');
  assert.equal((await service.getTickets('next-waiter'))[0].status, 'waitlist_offered');
  assert.equal((await fixture.repositories.ticketTiers.findById(tier.id)).remaining, 0);
});

test('released seats remain available when nobody is waiting', async (t) => {
  const fixture = await setupWaitlist(1);
  t.after(() => fixture.repositories.close());
  const { initialBooking, service, tier } = fixture;

  await service.cancelBooking(initialBooking.id);
  assert.equal((await fixture.repositories.ticketTiers.findById(tier.id)).remaining, 1);
  const replacement = await service.bookTickets('waitlist-event', {
    attendeeId: 'replacement-buyer',
    ticketTierId: tier.id,
    quantity: 1,
  });
  assert.equal(replacement.status, 'held');
});

test('a party of two receives both seats together when two seats are released', async (t) => {
  const fixture = await setupWaitlist(2);
  t.after(() => fixture.repositories.close());
  const { initialBooking, service, tier } = fixture;
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'party-of-two',
    ticketTierId: tier.id,
    quantity: 2,
  });
  await service.joinWaitlist('waitlist-event', {
    attendeeId: 'single-waiter',
    ticketTierId: tier.id,
    quantity: 1,
  });

  await service.cancelBooking(initialBooking.id);
  const offer = (await service.getTickets('party-of-two'))[0];
  assert.equal(offer.quantity, 2);
  assert.equal(offer.status, 'waitlist_offered');
  assert.equal((await service.getTickets('single-waiter')).length, 0);
  assert.equal((await fixture.repositories.ticketTiers.findById(tier.id)).remaining, 0);
});

async function setupWaitlist(capacity) {
  const repositories = createSqliteRepositories(':memory:');
  const clock = createFakeClock(START);
  const event = await repositories.events.save({
    id: 'waitlist-event',
    title: 'Waitlist event',
    venue: 'Hall',
    city: 'London',
    date: '2027-02-01',
    startAt: '2027-02-01T12:00:00Z',
    price: 2500,
    status: 'published',
  });
  const tier = await repositories.ticketTiers.save({
    id: 'waitlist-tier',
    eventId: event.id,
    name: 'General',
    price: 2500,
    quantity: capacity,
    remaining: capacity,
  });
  const service = createTicketingService(repositories, { clock });
  const initialBooking = await service.bookTickets(event.id, {
    attendeeId: 'initial-buyer',
    ticketTierId: tier.id,
    quantity: capacity,
  });
  return { clock, event, initialBooking, repositories, service, tier };
}
