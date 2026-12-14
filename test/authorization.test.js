import test from 'node:test';
import assert from 'node:assert/strict';
import './authTestEnv.js';
import { createHealthServer } from '../src/server.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createTrustedUserSession } from './trustedUserFixture.js';

test('authorization scopes organizer, attendee, and staff actions to their own data', async (t) => {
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

  const request = (method, path, { body, token } = {}) => fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: ['Bearer', token].join(' ') } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const signupAndLogin = async (email, role) => {
    return createTrustedUserSession(repositories, email, role);
  };
  const createEvent = async (organizer, title) => {
    const response = await request('POST', '/events', {
      token: organizer.token,
      body: { title, venue: 'Hall', city: 'London', startAt: '2027-01-01T18:00:00Z' },
    });
    assert.equal(response.status, 201);
    return (await response.json()).event;
  };
  const createTier = async (organizer, event) => {
    const response = await request('POST', `/events/${event.id}/ticket-tiers`, {
      token: organizer.token,
      body: { name: 'General', price: 2500, quantity: 3 },
    });
    assert.equal(response.status, 201);
    return (await response.json()).ticketTier;
  };
  const createPaidBooking = async (attendee, event, tier) => {
    const booked = await request('POST', `/events/${event.id}/bookings`, {
      token: attendee.token,
      body: { attendeeId: 'spoofed-account', ticketTierId: tier.id, quantity: 1 },
    });
    assert.equal(booked.status, 201);
    const { booking } = await booked.json();
    const paid = await request('POST', `/bookings/${booking.id}/payments`, {
      token: attendee.token,
      body: { card: '4242 4242 4242 4242', amount: booking.amount },
    });
    assert.equal(paid.status, 201);
    return booking;
  };

  const organizerA = await signupAndLogin('owner-a@example.test', 'organizer');
  const organizerB = await signupAndLogin('owner-b@example.test', 'organizer');
  const attendeeA = await signupAndLogin('attendee-a@example.test', 'attendee');
  const attendeeB = await signupAndLogin('attendee-b@example.test', 'attendee');
  const staffA = await signupAndLogin('staff-a@example.test', 'staff');
  const staffB = await signupAndLogin('staff-b@example.test', 'staff');
  const eventA = await createEvent(organizerA, 'Owner A event');
  const eventB = await createEvent(organizerB, 'Owner B event');
  const tierA = await createTier(organizerA, eventA);
  const tierB = await createTier(organizerB, eventB);
  const bookingA = await createPaidBooking(attendeeA, eventA, tierA);
  const bookingB = await createPaidBooking(attendeeB, eventB, tierB);
  const attendeeBTickets = await request('GET', `/attendees/${attendeeB.user.id}/tickets`, {
    token: attendeeB.token,
  });
  assert.equal(attendeeBTickets.status, 200);
  const qrPayloadB = (await attendeeBTickets.json()).tickets[0].qrPayload;
  assert.ok(qrPayloadB);

  assert.equal((await request('PATCH', `/events/${eventA.id}`, {
    body: { title: 'Unauthenticated edit' },
  })).status, 401);
  assert.equal((await request('PATCH', `/events/${eventB.id}`, {
    token: organizerA.token,
    body: { title: 'Cross-owner edit' },
  })).status, 403);
  assert.equal((await request('POST', `/events/${eventB.id}/publish`, {
    token: organizerA.token,
    body: {},
  })).status, 403);
  assert.equal((await request('POST', `/events/${eventB.id}/ticket-tiers`, {
    token: organizerA.token,
    body: { name: 'Unauthorized', price: 1, quantity: 1 },
  })).status, 403);
  assert.equal((await request('GET', `/events/${eventB.id}/bookings`, {
    token: organizerA.token,
  })).status, 403);
  assert.equal((await request('GET', `/events/${eventA.id}/bookings`)).status, 401);
  const ownEventBookings = await request('GET', `/events/${eventA.id}/bookings`, {
    token: organizerA.token,
  });
  assert.equal(ownEventBookings.status, 200);
  assert.deepEqual((await ownEventBookings.json()).bookings.map(({ id }) => id), [bookingA.id]);
  assert.equal((await request('PATCH', `/events/${eventA.id}`, {
    token: organizerA.token,
    body: { title: 'Owner A updated event' },
  })).status, 200);
  assert.equal((await request('POST', `/events/${eventA.id}/publish`, {
    token: organizerA.token,
    body: {},
  })).status, 200);

  const ownTickets = await request('GET', `/attendees/${attendeeA.user.id}/tickets`, {
    token: attendeeA.token,
  });
  assert.equal(ownTickets.status, 200);
  const ownTicketPayload = await ownTickets.json();
  assert.deepEqual(ownTicketPayload.tickets.map(({ bookingId }) => bookingId), [bookingA.id]);
  const qrPayloadA = ownTicketPayload.tickets[0].qrPayload;
  assert.ok(qrPayloadA);
  const attendeeOwnedBooking = await request('POST', `/events/${eventA.id}/bookings`, {
    token: attendeeA.token,
    body: { attendeeId: attendeeB.user.id, ticketTierId: tierA.id, quantity: 1 },
  });
  assert.equal(attendeeOwnedBooking.status, 201);
  const { booking: bookingToCancel } = await attendeeOwnedBooking.json();
  assert.equal(bookingToCancel.attendeeId, attendeeA.user.id);
  assert.equal((await request('POST', `/bookings/${bookingToCancel.id}/cancel`, {
    token: attendeeA.token,
    body: {},
  })).status, 200);
  assert.equal((await request('GET', `/attendees/${attendeeB.user.id}/tickets`, {
    token: attendeeA.token,
  })).status, 403);
  assert.equal((await request('POST', `/bookings/${bookingB.id}/cancel`, {
    token: attendeeA.token,
    body: {},
  })).status, 403);
  assert.equal((await request('POST', `/bookings/${bookingB.id}/payments`, {
    token: attendeeA.token,
    body: { card: '4242 4242 4242 4242', amount: bookingB.amount },
  })).status, 403);
  assert.equal((await request('POST', `/bookings/${bookingA.id}/cancel`, {
    body: {},
  })).status, 401);

  assert.equal((await request('PUT', `/events/${eventA.id}/staff/${staffA.user.id}`, {
    token: organizerA.token,
  })).status, 200);
  assert.equal((await request('PUT', `/events/${eventA.id}/staff/${staffB.user.id}`, {
    token: organizerB.token,
  })).status, 403);
  assert.equal((await request('POST', `/events/${eventA.id}/scan`, {
    body: { qrPayload: qrPayloadA },
  })).status, 401);
  assert.equal((await request('POST', `/events/${eventA.id}/scan`, {
    token: staffB.token,
    body: { qrPayload: qrPayloadA },
  })).status, 403);
  assert.equal((await request('POST', `/events/${eventB.id}/scan`, {
    token: staffA.token,
    body: { qrPayload: qrPayloadB },
  })).status, 403);
  assert.equal((await request('POST', `/events/${eventA.id}/scan`, {
    token: staffA.token,
    body: { qrPayload: qrPayloadB },
  })).status, 403);
  assert.equal((await request('GET', `/attendees/${attendeeA.user.id}/tickets`, {
    token: staffA.token,
  })).status, 403);
  assert.equal((await request('GET', '/api/bookings', {
    token: staffA.token,
  })).status, 403);
  assert.equal((await request('POST', `/events/${eventA.id}/bookings`, {
    token: staffA.token,
    body: { ticketTierId: tierA.id, quantity: 1 },
  })).status, 403);
  assert.equal((await request('POST', `/bookings/${bookingA.id}/cancel`, {
    token: staffA.token,
    body: {},
  })).status, 403);
  assert.equal((await request('PATCH', `/events/${eventA.id}`, {
    token: staffA.token,
    body: { title: 'Staff cannot edit' },
  })).status, 403);

  const scan = await request('POST', `/events/${eventA.id}/scan`, {
    token: staffA.token,
    body: { qrPayload: qrPayloadA },
  });
  assert.equal(scan.status, 200);
  assert.equal((await scan.json()).booking.status, 'checked_in');
  assert.equal((await request('POST', `/events/${eventA.id}/scan`, {
    token: staffA.token,
    body: { qrPayload: qrPayloadA },
  })).status, 409);

  const updatedOwnTickets = await request('GET', `/attendees/${attendeeA.user.id}/tickets`, {
    token: attendeeA.token,
  });
  assert.equal((await updatedOwnTickets.json()).tickets[0].checkInStatus, 'checked_in');
});
