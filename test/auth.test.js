import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import './authTestEnv.js';
import { createHealthServer } from '../src/server.js';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';
import { createAuthService } from '../src/security/auth.js';
import { createTrustedUserSession } from './trustedUserFixture.js';

test('signup stores salted scrypt hashes and login failures are indistinguishable', async () => {
  const repositories = createSqliteRepositories(':memory:');
  assert.throws(() => createAuthService(repositories.users, 'short'), /AUTH_SECRET/);
  const auth = createAuthService(repositories.users);

  try {
    const first = await auth.signup({
      email: ' First.User@example.test ',
      password: 'correct horse battery',
    });
    const second = await auth.signup({
      email: 'second.user@example.test',
      password: 'correct horse battery',
    });
    const savedFirst = await repositories.users.findByEmail('first.user@example.test');
    const savedSecond = await repositories.users.findByEmail('second.user@example.test');

    assert.equal(first.user.email, 'first.user@example.test');
    assert.equal(first.user.role, 'attendee');
    assert.equal(second.user.role, 'attendee');
    await assert.rejects(() => auth.signup({
      email: 'self-promoted@example.test',
      password: 'correct horse battery',
      role: 'organizer',
    }), (error) => error.code === 'INVALID_ARGUMENT');
    assert.notEqual(savedFirst.passwordSalt, savedSecond.passwordSalt);
    assert.notEqual(savedFirst.passwordHash, 'correct horse battery');
    assert.notEqual(savedFirst.passwordHash, savedSecond.passwordHash);
    assert.equal('passwordHash' in first, false);
    assert.equal('passwordSalt' in first, false);
    assert.doesNotMatch(JSON.stringify(first), /password|salt|hash/i);

    await assert.rejects(() => auth.signup({
      email: 'FIRST.USER@example.test',
      password: 'another correct horse',
    }), (error) => error.code === 'EMAIL_ALREADY_REGISTERED');

    const wrongPassword = await auth.login({
      email: 'first.user@example.test',
      password: 'wrong password',
    }).catch((error) => error);
    const unknownEmail = await auth.login({
      email: 'unknown@example.test',
      password: 'wrong password',
    }).catch((error) => error);
    assert.equal(wrongPassword.code, 'INVALID_CREDENTIALS');
    assert.equal(unknownEmail.code, 'INVALID_CREDENTIALS');
    assert.equal(wrongPassword.message, unknownEmail.message);

    const loggedIn = await auth.login({
      email: 'FIRST.USER@example.test',
      password: 'correct horse battery',
    });
    assert.doesNotMatch(JSON.stringify(loggedIn), /password|salt|hash/i);
    assert.equal(loggedIn.user.id, first.user.id);
    assert.deepEqual(auth.verifyToken(loggedIn.token).role, 'attendee');

    const [claimsPart] = loggedIn.token.split('.');
    const claims = JSON.parse(Buffer.from(claimsPart, 'base64url').toString('utf8'));
    assert.equal(claims.sub, first.user.id);
    assert.equal(claims.role, 'attendee');
    assert.ok(claims.exp > Math.floor(Date.now() / 1000));

    const now = Math.floor(Date.now() / 1000);
    const expiredPart = Buffer.from(JSON.stringify({
      ...claims,
      iat: now - 3599,
      exp: now - 1,
    })).toString('base64url');
    const expiredSignature = createHmac('sha256', process.env.AUTH_SECRET)
      .update(expiredPart)
      .digest('base64url');
    assert.throws(() => auth.verifyToken(`${expiredPart}.${expiredSignature}`), {
      code: 'AUTHENTICATION_REQUIRED',
    });
    assert.throws(() => auth.verifyToken(`${claimsPart}.${'A'.repeat(43)}`), {
      code: 'AUTHENTICATION_REQUIRED',
    });
  } finally {
    repositories.close();
  }
});

test('HTTP auth protects ticketing routes and enforces roles and booking ownership', async (t) => {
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
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const roleEscalation = await post('/auth/signup', {
    email: 'self-promoted@example.test',
    password: 'a sufficiently long password',
    role: 'organizer',
  });
  assert.equal(roleEscalation.status, 422);

  const attendeeResponse = await post('/auth/signup', {
    email: 'attendee@example.test',
    password: 'a sufficiently long password',
  });
  assert.equal(attendeeResponse.status, 201);
  const attendee = await attendeeResponse.json();
  const organizer = await createTrustedUserSession(
    repositories, 'organizer@example.test', 'organizer',
  );
  const anotherAttendee = await createTrustedUserSession(
    repositories, 'another@example.test', 'attendee',
  );
  const staff = await createTrustedUserSession(
    repositories, 'staff@example.test', 'staff',
  );
  for (const account of [organizer, attendee, anotherAttendee, staff]) {
    assert.equal('password' in account, false);
    assert.equal('passwordHash' in account, false);
    assert.equal('passwordSalt' in account, false);
  }

  const invalidExistingLogin = await post('/auth/login', {
    email: 'attendee@example.test',
    password: 'not the account password',
  });
  const invalidUnknownLogin = await post('/auth/login', {
    email: 'nobody@example.test',
    password: 'not the account password',
  });
  assert.equal(invalidExistingLogin.status, 401);
  assert.deepEqual(await invalidExistingLogin.json(), await invalidUnknownLogin.json());

  const missingToken = await post('/events', {
    title: 'Private setup', venue: 'Hall', city: 'London', startAt: '2027-01-01T18:00:00Z',
  });
  assert.equal(missingToken.status, 401);
  assert.equal((await missingToken.json()).error.code, 'AUTHENTICATION_REQUIRED');

  const wrongRole = await post('/events', {
    title: 'Private setup', venue: 'Hall', city: 'London', startAt: '2027-01-01T18:00:00Z',
  }, attendee.token);
  assert.equal(wrongRole.status, 403);

  const eventResponse = await post('/events', {
    title: 'Auth Protected Event',
    venue: 'Main Hall',
    city: 'London',
    startAt: '2027-01-01T18:00:00Z',
  }, organizer.token);
  assert.equal(eventResponse.status, 201);
  const { event } = await eventResponse.json();
  const tierResponse = await post(`/events/${event.id}/ticket-tiers`, {
    name: 'General', price: 2500, quantity: 3,
  }, organizer.token);
  const { ticketTier } = await tierResponse.json();
  assert.equal(tierResponse.status, 201);

  const bookingResponse = await post(`/events/${event.id}/bookings`, {
    attendeeId: 'spoofed-user-id',
    ticketTierId: ticketTier.id,
    quantity: 1,
  }, attendee.token);
  assert.equal(bookingResponse.status, 201);
  const { booking } = await bookingResponse.json();
  assert.equal(booking.attendeeId, attendee.user.id);

  const privateTickets = await fetch(`${baseUrl}/attendees/${anotherAttendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${attendee.token}` },
  });
  assert.equal(privateTickets.status, 403);

  const wrongOwnerCancel = await post(`/bookings/${booking.id}/cancel`, {}, anotherAttendee.token);
  assert.equal(wrongOwnerCancel.status, 403);

  const ownTickets = await fetch(`${baseUrl}/attendees/${attendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${attendee.token}` },
  });
  assert.equal(ownTickets.status, 200);
  assert.equal((await ownTickets.json()).tickets.length, 1);

  const staffTickets = await fetch(`${baseUrl}/attendees/${attendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${staff.token}` },
  });
  assert.equal(staffTickets.status, 403);

  const tamperedToken = `${attendee.token.slice(0, -1)}${attendee.token.endsWith('A') ? 'B' : 'A'}`;
  const tamperedAccess = await fetch(`${baseUrl}/attendees/${attendee.user.id}/tickets`, {
    headers: { authorization: `Bearer ${tamperedToken}` },
  });
  assert.equal(tamperedAccess.status, 401);
});
