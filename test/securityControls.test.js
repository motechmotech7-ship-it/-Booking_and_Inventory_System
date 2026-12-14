import test from 'node:test';
import assert from 'node:assert/strict';
import './authTestEnv.js';
import { createFakeClock } from '../src/clock.js';
import { createRateLimiter, SECURITY_HEADERS } from '../src/http/securityControls.js';
import { createHealthServer } from '../src/server.js';
import { inspectTrackedFiles } from '../scripts/check-secrets.js';

test('security headers are included on HTTP responses', async (t) => {
  const server = createHealthServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(response.status, 200);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(response.headers.get(name), value);
  }
});

test('login and scan endpoints return 429 with Retry-After when limited', async (t) => {
  const server = createHealthServer(undefined, {
    rateLimitOptions: {
      limits: {
        general: { max: 20, windowMs: 60_000 },
        login: { max: 1, windowMs: 60_000 },
        scan: { max: 1, windowMs: 60_000 },
      },
    },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const post = (path, body = {}) => fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  assert.equal((await post('/auth/login', { email: 'nobody@example.test', password: 'wrong' })).status, 401);
  const loginLimited = await post('/auth/login', { email: 'nobody@example.test', password: 'wrong' });
  assert.equal(loginLimited.status, 429);
  assert.ok(Number(loginLimited.headers.get('retry-after')) >= 1);
  assert.equal((await loginLimited.json()).error.code, 'RATE_LIMITED');

  assert.equal((await post('/events/event-1/scan', { qrPayload: 'ticket-1.signature' })).status, 401);
  const scanLimited = await post('/events/event-1/scan', { qrPayload: 'ticket-1.signature' });
  assert.equal(scanLimited.status, 429);
  assert.ok(Number(scanLimited.headers.get('retry-after')) >= 1);
});

test('login and scan rate limits return Retry-After while limits are per IP', () => {
  const clock = createFakeClock(1000);
  const limiter = createRateLimiter({
    clock,
    limits: {
      general: { max: 10, windowMs: 1000 },
      login: { max: 1, windowMs: 5000 },
      scan: { max: 1, windowMs: 2000 },
    },
    getClientIp: (request) => request.ip,
  });
  const request = (ip, method, pathname) => ({ ip, method });

  assert.equal(limiter(request('ip-a', 'POST', '/auth/login'), '/auth/login'), null);
  assert.equal(limiter(request('ip-a', 'POST', '/auth/login'), '/auth/login'), 5);
  assert.equal(limiter(request('ip-b', 'POST', '/auth/login'), '/auth/login'), null);
  assert.equal(limiter(request('ip-a', 'POST', '/events/event-1/scan'), '/events/event-1/scan'), null);
  assert.equal(limiter(request('ip-a', 'POST', '/events/event-1/scan'), '/events/event-1/scan'), 2);

  clock.advance(5000);
  assert.equal(limiter(request('ip-a', 'POST', '/auth/login'), '/auth/login'), null);
});

test('secret build check rejects committed env files and secret-looking values', () => {
  const files = new Map([
    ['.env', 'AUTH_SECRET=not-read'],
    ['src/config.js', "const signingSecret = 'a-real-secret-value-long-enough';"],
    ['.env.example', 'AUTH_SECRET=<generated-value>'],
    ['README.md', 'AUTH_SECRET=<generated-value>'],
  ]);
  const findings = inspectTrackedFiles([...files.keys()], (path) => files.get(path));
  assert.deepEqual(findings, [
    { path: '.env', reason: 'environment file must not be committed' },
    { path: 'src/config.js', reason: 'secret-looking string detected' },
  ]);
});
