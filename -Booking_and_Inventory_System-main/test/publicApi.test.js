import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bookTickets,
  cancelBooking,
  getCurrentUser,
  getMyTickets,
  login,
  logout,
  payBooking,
  searchEvents,
} from '../public/js/api.js';

test('public API fetches event data and sends supported search filters', async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (path, options) => {
    calls.push({ path, options });
    return Response.json({ events: [{
      id: 'event-1',
      title: 'A Live Event',
      category: 'Music',
      ticketTiers: [{ id: 'tier-1', price: 2500, remaining: 4 }],
    }] });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const events = await searchEvents({ text: 'jazz', city: 'London', startDate: '2027-01-01' });
  assert.equal(events[0].ticketTiers[0].price, 2500);
  assert.match(calls[0].path, /^\/events\?/);
  const query = new URL(calls[0].path, 'http://localhost').searchParams;
  assert.equal(query.get('text'), 'jazz');
  assert.equal(query.get('city'), 'London');
  assert.equal(query.get('startDate'), '2027-01-01');
  assert.equal(calls[0].options.headers.get('authorization'), null);
});

test('login session stays in memory and booking requests use its identity and bearer token', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const calls = [];
  globalThis.window = { location: { hash: '#/login' } };
  globalThis.fetch = async (path, options) => {
    calls.push({ path, options });
    if (path === '/auth/login') {
      return Response.json({
        token: 'signed-session-token',
        user: { id: 'attendee-1', email: 'person@example.test', role: 'attendee' },
      });
    }
    if (path === '/events/event-1/bookings') {
      return Response.json({
        booking: { id: 'booking-1', attendeeId: 'attendee-1', amount: 2500, status: 'held' },
      }, { status: 201 });
    }
    if (path === '/bookings/booking-1/payments') {
      return Response.json({ payment: { status: 'paid' }, booking: { status: 'paid' } }, { status: 201 });
    }
    if (path === '/bookings/booking-1/cancel') {
      return Response.json({
        booking: { id: 'booking-1', status: 'cancelled' },
        refund: { amount: 2000 },
      });
    }
    if (path === '/attendees/attendee-1/tickets') {
      return Response.json({ tickets: [{ bookingId: 'booking-1' }] });
    }
    throw new Error(`Unexpected API request: ${path}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    return logout();
  });

  const user = await login({ email: 'person@example.test', password: 'secret-password' });
  assert.deepEqual(user, { id: 'attendee-1', email: 'person@example.test', role: 'attendee' });
  assert.equal(getCurrentUser().role, 'attendee');
  assert.equal(calls[0].path, '/auth/login');
  assert.equal(calls[0].options.headers.get('authorization'), null);

  const booking = await bookTickets('event-1', {
    attendeeId: 'attacker-chosen-id',
    ticketTierId: 'tier-1',
    quantity: 1,
  });
  assert.equal(booking.attendeeId, 'attendee-1');
  assert.equal(calls[1].options.headers.get('authorization'), 'Bearer signed-session-token');
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    attendeeId: 'attendee-1',
    ticketTierId: 'tier-1',
    quantity: 1,
  });

  assert.equal((await payBooking('booking-1', { card: '4242', amount: 2500 })).booking.status, 'paid');
  const cancellation = await cancelBooking('booking-1');
  assert.equal(cancellation.booking.status, 'cancelled');
  assert.equal(cancellation.refund.amount, 2000);
  assert.equal((await getMyTickets())[0].bookingId, 'booking-1');
  await logout();
  assert.equal(getCurrentUser(), null);
});

test('expired sessions clear in-memory credentials and redirect to login on 401', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  globalThis.window = { location: { hash: '#/tickets' } };
  let loginRequest = true;
  globalThis.fetch = async (path) => {
    if (loginRequest) {
      loginRequest = false;
      return Response.json({
        token: 'expired-token',
        user: { id: 'attendee-1', email: 'person@example.test', role: 'attendee' },
      });
    }
    return Response.json({
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'A valid bearer token is required.' },
    }, { status: 401 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    return logout();
  });
  await login({ email: 'person@example.test', password: 'secret-password' });
  assert.equal(getCurrentUser().id, 'attendee-1');
  await assert.rejects(() => getMyTickets(), (error) => error.status === 401);
  assert.equal(globalThis.window.location.hash, '/login');
  assert.equal(getCurrentUser(), null);
});
