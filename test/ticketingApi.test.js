import test from 'node:test';
import assert from 'node:assert/strict';
import './authTestEnv.js';
import { createHealthServer } from '../src/server.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createTrustedUserSession } from './trustedUserFixture.js';

async function startFreshServer(t) {
  const repositories = createSqliteRepositories(':memory:');
  const server = createHealthServer(undefined, { repositories });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const post = (path, body, token) => fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

  const signup = async (email, role) => {
    return createTrustedUserSession(repositories, email, role, 'valid-test-password');
  };
  return { baseUrl, post, signup };
}

function assertNestedErrorShape(body) {
  assert.ok(body && typeof body === 'object');
  assert.equal(typeof body.error.code, 'string');
  assert.equal(typeof body.error.message, 'string');
  assert.doesNotMatch(JSON.stringify(body), /\n\s*at\s|Error:/);
}

// Acceptance: the complete ticket lifecycle succeeds against one fresh in-memory server.
test('ticketing happy path: create event through cancel booking', async (t) => {
  const { baseUrl, post, signup } = await startFreshServer(t);
  const organizer = await signup('api-happy-organizer@example.test', 'organizer');
  const attendee = await signup('api-happy-attendee@example.test', 'attendee');

  const eventResponse = await post('/events', {
    title: 'Fresh State Conference',
    venue: 'Grand Hall',
    city: 'London',
    startAt: '2026-12-20T18:00:00Z',
    price: 5000,
  }, organizer.token);
  assert.equal(eventResponse.status, 201);
  const { event } = await eventResponse.json();

  const tierResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'General',
    price: 4500,
    quantity: 3,
  }, organizer.token);
  assert.equal(tierResponse.status, 201);
  const { ticketTier } = await tierResponse.json();

  const publishResponse = await post(`/events/${event.id}/publish`, {}, organizer.token);
  assert.equal(publishResponse.status, 200);

  const searchResponse = await fetch(`${baseUrl}/events?text=conference&city=London&maxPrice=5000`);
  assert.equal(searchResponse.status, 200);
  const searchResult = await searchResponse.json();
  assert.equal(searchResult.events.length, 1);
  assert.equal(searchResult.events[0].id, event.id);

  const bookResponse = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'attendee-happy',
    ticketTierId: ticketTier.id,
    quantity: 2,
  }, attendee.token);
  assert.equal(bookResponse.status, 201);
  const { booking } = await bookResponse.json();

  const payResponse = await post(`/bookings/${booking.id}/payments`, {
    card: '4242424242424242',
    amount: booking.amount,
  }, attendee.token);
  assert.equal(payResponse.status, 201);
  assert.equal((await payResponse.json()).booking.status, 'paid');

  const cancelResponse = await post(`/bookings/${booking.id}/cancel`, {}, attendee.token);
  assert.equal(cancelResponse.status, 200);
  const cancellation = await cancelResponse.json();
  assert.equal(cancellation.booking.status, 'cancelled');
  assert.ok(Number.isSafeInteger(cancellation.refund.amount));

  const ticketsResponse = await fetch(`${baseUrl}/attendees/${attendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${attendee.token}` },
  });
  assert.equal(ticketsResponse.status, 200);
  assert.equal((await ticketsResponse.json()).tickets.length, 1);
});

// Acceptance: unknown event routes return 404 without exposing implementation details.
test('ticketing failures return 404 for unknown events', async (t) => {
  const { post, signup } = await startFreshServer(t);
  const organizer = await signup('api-unknown-organizer@example.test', 'organizer');

  const response = await post('/events/missing-event/ticket-tiers', {
    name: 'General',
    price: 4500,
    quantity: 10,
  }, organizer.token);
  assert.equal(response.status, 404);
  const body = await response.json();
  assertNestedErrorShape(body);
  assert.equal(body.error.code, 'EVENT_NOT_FOUND');
});

// Acceptance: a booking above remaining tier quantity returns 409 SOLD_OUT.
test('ticketing failures return 409 SOLD_OUT when stock is exceeded', async (t) => {
  const { post, signup } = await startFreshServer(t);
  const organizer = await signup('api-capacity-organizer@example.test', 'organizer');
  const attendee = await signup('api-capacity-attendee@example.test', 'attendee');

  const eventResponse = await post('/events', {
    title: 'Small Event', venue: 'Room 1', city: 'Paris', startAt: '2026-11-10T18:00:00Z', price: 2500,
  }, organizer.token);
  const { event } = await eventResponse.json();

  const tierResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'Limited', price: 2500, quantity: 2,
  }, organizer.token);
  const { ticketTier } = await tierResponse.json();

  const response = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'attendee-oversize',
    ticketTierId: ticketTier.id,
    quantity: 3,
  }, attendee.token);
  assert.equal(response.status, 409);
  const body = await response.json();
  assertNestedErrorShape(body);
  assert.equal(body.error.code, 'SOLD_OUT');
});

test('ticket waitlist offers are attendee-scoped and can be accepted through the API', async (t) => {
  const { baseUrl, post, signup } = await startFreshServer(t);
  const organizer = await signup('api-waitlist-organizer@example.test', 'organizer');
  const attendee = await signup('api-waitlist-attendee@example.test', 'attendee');

  const eventResponse = await post('/events', {
    title: 'Waitlist Event',
    venue: 'Room 3',
    city: 'Rome',
    startAt: '2027-06-10T18:00:00Z',
  }, organizer.token);
  const { event } = await eventResponse.json();
  const tierResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'Final seat',
    price: 2500,
    quantity: 1,
  }, organizer.token);
  const { ticketTier } = await tierResponse.json();

  const initialResponse = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'ignored-client-id',
    ticketTierId: ticketTier.id,
    quantity: 1,
  }, attendee.token);
  assert.equal(initialResponse.status, 201, await initialResponse.clone().text());
  const { booking: initialBooking } = await initialResponse.json();
  const joined = await post(`/events/${event.id}/waitlist`, {
    ticketTierId: ticketTier.id,
    quantity: 1,
  }, attendee.token);
  assert.equal(joined.status, 201, await joined.clone().text());

  const cancellation = await post(`/bookings/${initialBooking.id}/cancel`, {}, attendee.token);
  assert.equal(cancellation.status, 200);
  const ticketsResponse = await fetch(`${baseUrl}/attendees/${attendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${attendee.token}` },
  });
  const { tickets } = await ticketsResponse.json();
  const offer = tickets.find((ticket) => ticket.status === 'waitlist_offered');
  assert.ok(offer);

  const accepted = await post(`/bookings/${offer.bookingId}/waitlist/accept`, {}, attendee.token);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).booking.status, 'held');
});

// Acceptance: negative quantity, decimal-free string price, and huge quantity fail cleanly.
test('ticketing validation rejects bad quantities and string prices', async (t) => {
  const { baseUrl, post, signup } = await startFreshServer(t);
  const organizer = await signup('api-validation-organizer@example.test', 'organizer');
  const attendee = await signup('api-validation-attendee@example.test', 'attendee');

  const eventResponse = await post('/events', {
    title: 'Validation Event', venue: 'Room 2', city: 'Berlin', startAt: '2026-10-10T18:00:00Z', price: 3000,
  }, organizer.token);
  assert.equal(eventResponse.status, 201);
  const { event } = await eventResponse.json();

  const negativePriceResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'String Price', price: '3000', quantity: 10,
  }, organizer.token);
  assert.equal(negativePriceResponse.status, 422);
  assertNestedErrorShape(await negativePriceResponse.json());

  const tierResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'General', price: 3000, quantity: 10,
  }, organizer.token);
  assert.equal(tierResponse.status, 201);
  const { ticketTier } = await tierResponse.json();

  const negativeQuantityResponse = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'attendee-negative', ticketTierId: ticketTier.id, quantity: -1,
  }, attendee.token);
  assert.equal(negativeQuantityResponse.status, 422);
  assertNestedErrorShape(await negativeQuantityResponse.json());

  const hugeQuantityResponse = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'attendee-huge', ticketTierId: ticketTier.id, quantity: 999999999999999999,
  }, attendee.token);
  assert.equal(hugeQuantityResponse.status, 422);
  assertNestedErrorShape(await hugeQuantityResponse.json());

  const missingFieldResponse = await post('/events', { title: 'Missing fields' }, organizer.token);
  assert.equal(missingFieldResponse.status, 422);
  assertNestedErrorShape(await missingFieldResponse.json());

  const invalidStartResponse = await post('/events', {
    title: 'Missing offset',
    venue: 'Room 2',
    city: 'Berlin',
    startAt: '2026-10-10T18:00:00',
  }, organizer.token);
  assert.equal(invalidStartResponse.status, 422);
  assertNestedErrorShape(await invalidStartResponse.json());

  const malformedResponse = await fetch(`${baseUrl}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${organizer.token}` },
    body: '{',
  });
  assert.equal(malformedResponse.status, 400);
  assertNestedErrorShape(await malformedResponse.json());
});
