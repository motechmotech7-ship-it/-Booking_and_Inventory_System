import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './authTestEnv.js';
import { createHealthServer } from '../src/server.js';
import { createFileInventoryStore } from '../src/persistence/fileInventoryStore.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createTrustedUserSession } from './trustedUserFixture.js';

test('health server reports status and handles unsupported requests', async (t) => {
  const server = createHealthServer();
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

  const healthResponse = await fetch(`${baseUrl}/health`);
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), { status: 'ok' });

  const staticResponse = await fetch(`${baseUrl}/`);
  assert.equal(staticResponse.status, 200);
  assert.match(staticResponse.headers.get('content-type'), /^text\/html/);
  assert.match(await staticResponse.text(), /Gather — Find your next live experience/);

  const staticMethodResponse = await fetch(`${baseUrl}/`, { method: 'POST' });
  assert.equal(staticMethodResponse.status, 405);

  const traversalResponse = await fetch(`${baseUrl}/%2e%2e%2fpackage.json`);
  assert.equal(traversalResponse.status, 400);
  assert.equal((await traversalResponse.json()).error.code, 'INVALID_ARGUMENT');

  const methodResponse = await fetch(`${baseUrl}/health`, { method: 'POST' });
  assert.equal(methodResponse.status, 405);

  const missingResponse = await fetch(`${baseUrl}/missing`);
  assert.equal(missingResponse.status, 404);
});

test('inventory API supports booking, waitlisting, and cancellation', async (t) => {
  const server = createHealthServer([
    { id: 'item-1', name: 'Test camera', category: 'Photo', stock: 1 },
  ]);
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
  const accountResponse = await fetch(`${baseUrl}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'inventory-attendee@example.test', password: 'valid-test-password' }),
  });
  const { user, token } = await accountResponse.json();
  const personId = user.id;
  const requestJson = (url, method, body) => fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });

  const initialItems = await fetch(`${baseUrl}/api/items?personId=${personId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.deepEqual((await initialItems.json()).items, [{
    id: 'item-1',
    name: 'Test camera',
    category: 'Photo',
    stock: 1,
    waitlistCount: 0,
    isWaitlisted: false,
  }]);

  const bookResponse = await requestJson('/api/items/item-1/book', 'POST', { personId });
  assert.equal(bookResponse.status, 201);
  const { booking } = await bookResponse.json();
  assert.equal(booking.personId, personId);

  const waitlistResponse = await requestJson('/api/items/item-1/waitlist', 'POST', { personId });
  assert.deepEqual(await waitlistResponse.json(), { joined: true });

  const cancelResponse = await requestJson(`/api/bookings/${booking.id}/cancel`, 'POST', {});
  const cancelled = await cancelResponse.json();
  assert.equal(cancelled.booking.status, 'cancelled');
  assert.equal(cancelled.booking.promotedBooking.personId, personId);

  const crossOwnerBookingsResponse = await requestJson('/api/bookings?personId=someone-else', 'GET', {});
  assert.equal(crossOwnerBookingsResponse.status, 403);
  const bookingsResponse = await requestJson(`/api/bookings?personId=${personId}`, 'GET', {});
  const { bookings } = await bookingsResponse.json();
  assert.equal(bookings.length, 2);
  assert.ok(bookings.some((entry) => entry.status === 'active'));
});

test('ticketing API creates, publishes, books, pays, cancels and lists tickets', async (t) => {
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
  const signup = async (email, role) => {
    return createTrustedUserSession(repositories, email, role, 'valid-test-password');
  };
  const organizer = await signup('ticketing-organizer@example.test', 'organizer');
  const attendee = await signup('ticketing-attendee@example.test', 'attendee');
  const post = (path, body, token = organizer.token) => fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

  const eventResponse = await post('/events', {
    title: 'Design Conference',
    venue: 'Grand Hall',
    city: 'London',
    startAt: '2026-12-20T18:00:00Z',
    price: 5000,
  });
  assert.equal(eventResponse.status, 201);
  const { event } = await eventResponse.json();

  const tierResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'General',
    price: 4500,
    quantity: 2,
  });
  assert.equal(tierResponse.status, 201);
  const { ticketTier } = await tierResponse.json();

  const publishResponse = await post(`/events/${event.id}/publish`, {});
  assert.equal(publishResponse.status, 200);

  const bookResponse = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'attendee-1',
    ticketTierId: ticketTier.id,
    quantity: 1,
  }, attendee.token);
  assert.equal(bookResponse.status, 201);
  const { booking } = await bookResponse.json();

  const declineResponse = await post(`/bookings/${booking.id}/payments`, {
    card: '4000 0000 0000 0002',
    amount: booking.amount,
  }, attendee.token);
  assert.equal(declineResponse.status, 422);
  assert.equal((await declineResponse.json()).error.code, 'PAYMENT_FAILED');

  const paymentResponse = await post(`/bookings/${booking.id}/payments`, {
    card: '4242 4242 4242 4242',
    amount: booking.amount,
  }, attendee.token);
  assert.equal(paymentResponse.status, 201);

  const searchResponse = await fetch(`${baseUrl}/events?text=conference&city=London&maxPrice=5000`);
  assert.equal(searchResponse.status, 200);
  assert.equal((await searchResponse.json()).events.length, 1);

  const cancelResponse = await post(`/bookings/${booking.id}/cancel`, {}, attendee.token);
  assert.equal(cancelResponse.status, 200);

  const ticketsResponse = await fetch(`${baseUrl}/attendees/${attendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${attendee.token}` },
  });
  assert.equal(ticketsResponse.status, 200);
  assert.equal((await ticketsResponse.json()).tickets.length, 1);

  const invalidResponse = await post('/events', { title: '' }, organizer.token);
  assert.equal(invalidResponse.status, 422);
  assert.ok((await invalidResponse.json()).error.code);
});

test('inventory API restores stock, bookings, and waitlist order after a restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'booking-server-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createFileInventoryStore(join(directory, 'inventory.json'));
  const initialItems = [{ id: 'item-1', name: 'Test camera', category: 'Photo', stock: 1 }];

  async function listen(server) {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    return `http://127.0.0.1:${address.port}`;
  }

  async function close(server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  const firstServer = createHealthServer(initialItems, {
    dbPath: join(directory, 'ticketing.sqlite'),
    saveState: (state) => store.save(state),
  });
  const firstBaseUrl = await listen(firstServer);
  let booking;
  let firstUser;
  let waitlistUser;
  try {
    const firstSignup = await fetch(`${firstBaseUrl}/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'restart-first@example.test', password: 'valid-test-password' }),
    });
    firstUser = await firstSignup.json();
    const secondSignup = await fetch(`${firstBaseUrl}/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'restart-second@example.test', password: 'valid-test-password' }),
    });
    waitlistUser = await secondSignup.json();
    const booked = await fetch(`${firstBaseUrl}/api/items/item-1/book`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${firstUser.token}` },
      body: JSON.stringify({ personId: 'tampered-owner' }),
    });
    booking = (await booked.json()).booking;
    for (const account of [waitlistUser, firstUser]) {
      await fetch(`${firstBaseUrl}/api/items/item-1/waitlist`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${account.token}` },
        body: JSON.stringify({ personId: 'tampered-person' }),
      });
    }
  } finally {
    await close(firstServer);
  }

  const savedState = await store.load();
  const secondServer = createHealthServer(savedState.items, {
    state: savedState,
    dbPath: join(directory, 'ticketing.sqlite'),
    saveState: (state) => store.save(state),
  });
  const secondBaseUrl = await listen(secondServer);
  try {
    const loginResponse = await fetch(`${secondBaseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'restart-second@example.test', password: 'valid-test-password' }),
    });
    waitlistUser = await loginResponse.json();
    const itemsResponse = await fetch(`${secondBaseUrl}/api/items?personId=${waitlistUser.user.id}`, {
      headers: { authorization: `Bearer ${waitlistUser.token}` },
    });
    const { items } = await itemsResponse.json();
    assert.equal(items[0].stock, 0);
    assert.equal(items[0].waitlistCount, 2);
    assert.equal(items[0].isWaitlisted, true);

    const cancelled = await fetch(`${secondBaseUrl}/api/bookings/${booking.id}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${firstUser.token}` },
    });
    const result = await cancelled.json();
    assert.equal(result.booking.promotedBooking.personId, waitlistUser.user.id);
  } finally {
    await close(secondServer);
  }
});
