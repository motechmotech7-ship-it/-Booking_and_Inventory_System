import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, dirname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInventory } from './domain/inventory.js';
import {
  BOOKING_ALREADY_CANCELLED,
  BOOKING_NOT_FOUND,
  DomainError,
  FORBIDDEN,
  INVALID_ARGUMENT,
  INVALID_STATE_TRANSITION,
  ITEM_NOT_FOUND,
  SOLD_OUT,
} from './domain/errors.js';
import { createFileInventoryStore } from './persistence/fileInventoryStore.js';
import { createSqliteRepositories } from './repository/sqliteRepositories.js';
import { createTicketingService } from './service/ticketingService.js';
import { startBookingExpiryJob } from './service/bookingExpiryJob.js';
import { createAuthService, AuthenticationError } from './security/auth.js';
import { createSystemClock } from './clock.js';
import { createTicketingRouteHandler } from './http/ticketingRoutes.js';
import { mapDomainErrorToStatus, toErrorResponse } from './http/errorMapper.js';
import { createRateLimiter, SECURITY_HEADERS } from './http/securityControls.js';

const DEFAULT_ITEMS = [
  { id: 'camera-kit', name: 'Cinema camera kit', category: 'Photography', stock: 3 },
  { id: 'field-audio', name: 'Field audio recorder', category: 'Audio', stock: 2 },
  { id: 'projector', name: 'Portable projector', category: 'Presentation', stock: 1 },
  { id: 'lighting-kit', name: 'Studio lighting kit', category: 'Lighting', stock: 2 },
];

const PUBLIC_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), '../public');

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
};

function rawUrlContainsTraversal(rawUrl) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawUrl.split('?')[0]);
  } catch {
    return true;
  }
  return decoded.split(/[\\/]/).includes('..');
}

async function servePublicFile(request, response, pathname) {
  if (rawUrlContainsTraversal(request.url ?? '/')) {
    sendJson(response, 400, { error: { code: INVALID_ARGUMENT, message: 'Path traversal is not allowed' } });
    return true;
  }

  const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
  let filePath;
  try {
    filePath = resolve(PUBLIC_DIRECTORY, relativePath);
  } catch {
    sendJson(response, 400, { error: { code: INVALID_ARGUMENT, message: 'Invalid path' } });
    return true;
  }

  if (filePath !== PUBLIC_DIRECTORY && !filePath.startsWith(`${PUBLIC_DIRECTORY}${sep}`)) {
    sendJson(response, 400, { error: { code: INVALID_ARGUMENT, message: 'Path traversal is not allowed' } });
    return true;
  }

  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    return false;
  }
  if (!fileStat.isFile()) {
    return false;
  }

  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }));
    return true;
  }

  try {
    const content = await readFile(filePath);
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
    });
    response.end(content);
  } catch {
    sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
  }
  return true;
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
  let rawBody = '';
  for await (const chunk of request) {
    rawBody += chunk;
    if (rawBody.length > 1_000_000) {
      throw new DomainError(INVALID_ARGUMENT, 'Request body is too large');
    }
  }

  if (!rawBody) {
    return {};
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new DomainError(INVALID_ARGUMENT, 'Request body must be valid JSON');
  }
}

export function createHealthServer(items = DEFAULT_ITEMS, options = {}) {
  const {
    state = null,
    saveState,
    dbPath = process.env.DB_PATH ?? ':memory:',
    repositories: suppliedRepositories,
    ticketingService,
    clock = createSystemClock(),
    bookingExpiryIntervalMs,
    rateLimitOptions,
  } = options;
  const repositories = suppliedRepositories ?? createSqliteRepositories(dbPath);
  let auth;
  try {
    auth = createAuthService(repositories.users, process.env.AUTH_SECRET, { clock });
  } catch (error) {
    if (repositories.close) repositories.close();
    throw error;
  }
  const inventory = createInventory(items, state);
  const service = ticketingService ?? createTicketingService(repositories, { clock });
  const expiryJob = startBookingExpiryJob(service, {
    clock,
    ...(bookingExpiryIntervalMs === undefined ? {} : { intervalMs: bookingExpiryIntervalMs }),
  });
  const handleTicketingRoute = createTicketingRouteHandler(service, auth);
  const checkRateLimit = createRateLimiter({ clock, ...rateLimitOptions });
  const persistInventory = async () => {
    if (saveState) {
      await saveState(inventory.exportState());
    }
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const { pathname } = url;
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }

    try {
      const retryAfter = checkRateLimit(request, pathname);
      if (retryAfter !== null) {
        response.setHeader('retry-after', String(retryAfter));
        sendJson(response, 429, {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests. Please retry after the indicated delay.',
          },
        });
        return;
      }

      if (pathname === '/health') {
        if (request.method === 'GET') {
          sendJson(response, 200, { status: 'ok' });
        } else {
          response.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }));
        }
        return;
      }

      if (await servePublicFile(request, response, pathname)) {
        return;
      }

      if (await handleTicketingRoute(request, response, url)) {
        return;
      }

      if (pathname === '/api/items' && request.method === 'GET') {
        const requestedPersonId = url.searchParams.get('personId');
        let visiblePersonId = null;
        if (requestedPersonId) {
          const user = auth.requireRole(request, ['attendee']);
          if (requestedPersonId !== user.id) {
            throw new AuthenticationError(FORBIDDEN, 'You can only view your own waitlist status.');
          }
          visiblePersonId = requestedPersonId;
        }
        const itemsWithStatus = inventory.getItems().map((item) => ({
          ...item,
          isWaitlisted: visiblePersonId
            ? inventory.isWaitlisted(item.id, visiblePersonId)
            : false,
        }));
        sendJson(response, 200, { items: itemsWithStatus });
        return;
      }

      if (pathname === '/api/bookings' && request.method === 'GET') {
        const user = auth.requireRole(request, ['attendee']);
        const requestedPersonId = url.searchParams.get('personId');
        if (requestedPersonId && requestedPersonId !== user.id) {
          throw new AuthenticationError(FORBIDDEN, 'You can only view your own bookings.');
        }
        const bookings = inventory.getBookings().filter((booking) => booking.personId === user.id);
        sendJson(response, 200, { bookings });
        return;
      }

      const bookMatch = pathname.match(/^\/api\/items\/([^/]+)\/book$/);
      if (bookMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const body = await readJsonBody(request);
        const booking = inventory.book(decodeURIComponent(bookMatch[1]), user.id);
        await persistInventory();
        sendJson(response, 201, { booking });
        return;
      }

      const waitlistMatch = pathname.match(/^\/api\/items\/([^/]+)\/waitlist$/);
      if (waitlistMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const body = await readJsonBody(request);
        const itemId = decodeURIComponent(waitlistMatch[1]);
        const joined = inventory.joinWaitlist(itemId, user.id);
        await persistInventory();
        sendJson(response, 200, { joined });
        return;
      }
      if (waitlistMatch && request.method === 'DELETE') {
        const user = auth.requireRole(request, ['attendee']);
        const itemId = decodeURIComponent(waitlistMatch[1]);
        const left = inventory.leaveWaitlist(itemId, user.id);
        await persistInventory();
        sendJson(response, 200, { left });
        return;
      }

      const cancelMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/cancel$/);
      if (cancelMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const bookingId = decodeURIComponent(cancelMatch[1]);
        const existingBooking = inventory.getBookings().find((entry) => entry.id === bookingId);
        if (existingBooking && existingBooking.personId !== user.id) {
          throw new AuthenticationError(FORBIDDEN, 'You can only manage your own bookings.');
        }
        const booking = inventory.cancel(bookingId);
        await persistInventory();
        sendJson(response, 200, { booking });
        return;
      }
      if (cancelMatch) {
        response.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      }

      if (pathname === '/api/items') {
        response.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      }
      if (pathname === '/api/bookings') {
        response.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      }

      if (bookMatch) {
        response.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      }
      if (waitlistMatch) {
        response.writeHead(405, { allow: 'POST, DELETE', 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }));
        return;
      }

      sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    } catch (error) {
      if (error instanceof DomainError || error instanceof AuthenticationError) {
        sendJson(response, mapDomainErrorToStatus(error), toErrorResponse(error));
        return;
      }
      sendJson(response, 500, { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
    }
  });

  server.on('close', () => {
    expiryJob.stop();
    if (repositories.close) repositories.close();
  });
  return server;
}

async function startServer() {
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), '../.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error('PORT must be an integer between 0 and 65535');
  }

  const dataPath = process.env.INVENTORY_PATH
    ?? resolve(dirname(fileURLToPath(import.meta.url)), '../data/inventory.json');
  const store = createFileInventoryStore(resolve(dataPath));
  const state = await store.load();
  const dbPath = process.env.DB_PATH
    ?? resolve(dirname(fileURLToPath(import.meta.url)), '../data/ticketing.sqlite');
  const server = createHealthServer(state?.items ?? DEFAULT_ITEMS, {
    state,
    dbPath,
    saveState: (snapshot) => store.save(snapshot),
  });
  server.listen(port, () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      console.log(`Inventory server listening on port ${address.port}`);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startServer();
}
