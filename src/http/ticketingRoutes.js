import { DomainError, FORBIDDEN, INVALID_ARGUMENT } from '../domain/errors.js';
import { AuthenticationError } from '../security/auth.js';
import { mapDomainErrorToStatus, toErrorResponse } from './errorMapper.js';

export class HttpRequestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 1_000_000) {
      throw new HttpRequestError('INVALID_REQUEST', 'Request body is too large');
    }
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpRequestError('INVALID_JSON', 'Request body must be valid JSON');
  }
}

function assertExactFields(body, allowedFields, requiredFields = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpRequestError('INVALID_REQUEST', 'Request body must be a JSON object');
  }
  for (const field of Object.keys(body)) {
    if (!allowedFields.includes(field)) {
      throw new HttpRequestError('INVALID_REQUEST', `Unknown field: ${field}`);
    }
  }
  for (const field of requiredFields) {
    if (body[field] === undefined) {
      throw new HttpRequestError('INVALID_REQUEST', `Missing required field: ${field}`);
    }
  }
}

function parseSearchQuery(url) {
  const query = {};
  const text = url.searchParams.get('text');
  const city = url.searchParams.get('city');
  const startDate = url.searchParams.get('startDate');
  const endDate = url.searchParams.get('endDate');
  const maxPriceText = url.searchParams.get('maxPrice');

  if (text !== null) query.text = text;
  if (city !== null) query.city = city;
  if (startDate !== null) query.startDate = startDate;
  if (endDate !== null) query.endDate = endDate;
  if (maxPriceText !== null) {
    if (!/^\d+$/.test(maxPriceText)) {
      throw new HttpRequestError('INVALID_REQUEST', 'maxPrice must be a non-negative integer number of cents');
    }
    query.maxPrice = Number(maxPriceText);
    if (!Number.isSafeInteger(query.maxPrice)) {
      throw new HttpRequestError('INVALID_REQUEST', 'maxPrice is outside the safe integer range');
    }
  }
  if (startDate !== null && endDate !== null && endDate < startDate) {
    throw new HttpRequestError('INVALID_REQUEST', 'endDate must not be before startDate');
  }
  return query;
}

export function createTicketingRouteHandler(service, auth) {
  return async function handleTicketingRoute(request, response, url) {
    const { pathname } = url;

    try {
      if (pathname === '/auth/signup' && request.method === 'POST') {
        const body = await readJsonBody(request);
        assertExactFields(body, ['email', 'password'], ['email', 'password']);
        const session = await auth.signup(body);
        sendJson(response, 201, session);
        return true;
      }

      if (pathname === '/auth/login' && request.method === 'POST') {
        const body = await readJsonBody(request);
        assertExactFields(body, ['email', 'password'], ['email', 'password']);
        const session = await auth.login(body);
        sendJson(response, 200, session);
        return true;
      }

      if (pathname === '/events' && request.method === 'POST') {
        const user = auth.requireRole(request, ['organizer']);
        const body = await readJsonBody(request);
        assertExactFields(body, ['title', 'venue', 'city', 'startAt', 'price'], ['title', 'venue', 'city', 'startAt']);
        const event = await service.createEvent(body, user.id);
        sendJson(response, 201, { event });
        return true;
      }

      const eventMatch = pathname.match(/^\/events\/([^/]+)$/);
      if (eventMatch && request.method === 'PATCH') {
        const user = auth.requireRole(request, ['organizer']);
        const body = await readJsonBody(request);
        assertExactFields(body, ['title', 'venue', 'city', 'startAt', 'price']);
        if (Object.keys(body).length === 0) {
          throw new HttpRequestError('INVALID_REQUEST', 'At least one event field is required');
        }
        const event = await service.editEvent(decodeURIComponent(eventMatch[1]), body, user.id);
        sendJson(response, 200, { event });
        return true;
      }

      const publishMatch = pathname.match(/^\/events\/([^/]+)\/publish$/);
      if (publishMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['organizer']);
        await readJsonBody(request);
        const event = await service.publishEvent(decodeURIComponent(publishMatch[1]), user.id);
        sendJson(response, 200, { event });
        return true;
      }

      const tiersMatch = pathname.match(/^\/events\/([^/]+)\/ticket-tiers$/);
      if (tiersMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['organizer']);
        const body = await readJsonBody(request);
        assertExactFields(body, ['name', 'price', 'quantity'], ['name', 'price', 'quantity']);
        const ticketTier = await service.createTicketTier(decodeURIComponent(tiersMatch[1]), body, user.id);
        sendJson(response, 201, { ticketTier });
        return true;
      }

      const waitlistMatch = pathname.match(/^\/events\/([^/]+)\/waitlist$/);
      if (waitlistMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const body = await readJsonBody(request);
        assertExactFields(body, ['ticketTierId', 'quantity'], ['ticketTierId', 'quantity']);
        const entry = await service.joinWaitlist(decodeURIComponent(waitlistMatch[1]), {
          ...body,
          attendeeId: user.id,
        });
        sendJson(response, 201, { entry });
        return true;
      }

      const eventBookingsMatch = pathname.match(/^\/events\/([^/]+)\/bookings$/);
      if (eventBookingsMatch && request.method === 'GET') {
        const user = auth.requireRole(request, ['organizer']);
        const bookings = await service.getEventBookings(
          decodeURIComponent(eventBookingsMatch[1]),
          user.id,
        );
        sendJson(response, 200, { bookings });
        return true;
      }

      const staffAssignmentMatch = pathname.match(/^\/events\/([^/]+)\/staff\/([^/]+)$/);
      if (staffAssignmentMatch && ['PUT', 'DELETE'].includes(request.method)) {
        const user = auth.requireRole(request, ['organizer']);
        const eventId = decodeURIComponent(staffAssignmentMatch[1]);
        const staffId = decodeURIComponent(staffAssignmentMatch[2]);
        if (request.method === 'PUT') {
          await service.assignStaff(eventId, user.id, staffId);
          sendJson(response, 200, { assigned: true });
        } else {
          const removed = await service.unassignStaff(eventId, user.id, staffId);
          sendJson(response, 200, { removed });
        }
        return true;
      }

      const scanMatch = pathname.match(/^\/events\/([^/]+)\/scan$/);
      if (scanMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['staff']);
        const body = await readJsonBody(request);
        assertExactFields(body, ['qrPayload'], ['qrPayload']);
        const booking = await service.scanTicket(
          decodeURIComponent(scanMatch[1]),
          body.qrPayload,
          user.id,
        );
        sendJson(response, 200, { booking });
        return true;
      }

      if (pathname === '/events' && request.method === 'GET') {
        const events = await service.searchEvents(parseSearchQuery(url));
        sendJson(response, 200, { events });
        return true;
      }

      if (pathname === '/organizer/events' && request.method === 'GET') {
        const user = auth.requireRole(request, ['organizer']);
        const events = await service.getOrganizerEvents(user.id);
        sendJson(response, 200, { events });
        return true;
      }

      const bookingMatch = pathname.match(/^\/events\/([^/]+)\/bookings$/);
      if (bookingMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const body = await readJsonBody(request);
        assertExactFields(body, ['attendeeId', 'ticketTierId', 'quantity'], ['attendeeId', 'ticketTierId', 'quantity']);
        const booking = await service.bookTickets(decodeURIComponent(bookingMatch[1]), {
          ...body,
          attendeeId: user.id,
        });
        sendJson(response, 201, { booking });
        return true;
      }

      const paymentMatch = pathname.match(/^\/bookings\/([^/]+)\/payments$/);
      if (paymentMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const bookingId = decodeURIComponent(paymentMatch[1]);
        const booking = await service.getBooking(bookingId);
        if (booking && booking.attendeeId !== user.id) {
          throw new AuthenticationError(FORBIDDEN, 'You can only manage your own bookings.');
        }
        const body = await readJsonBody(request);
        assertExactFields(body, ['card', 'amount'], ['card', 'amount']);
        const result = await service.payBooking(bookingId, body);
        sendJson(response, 201, result);
        return true;
      }

      const waitlistActionMatch = pathname.match(/^\/bookings\/([^/]+)\/waitlist\/(accept|decline)$/);
      if (waitlistActionMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const [, bookingIdText, action] = waitlistActionMatch;
        const bookingId = decodeURIComponent(bookingIdText);
        const body = await readJsonBody(request);
        assertExactFields(body, []);
        const booking = action === 'accept'
          ? await service.acceptWaitlistOffer(bookingId, user.id)
          : await service.declineWaitlistOffer(bookingId, user.id);
        sendJson(response, 200, { booking });
        return true;
      }

      const cancelMatch = pathname.match(/^\/bookings\/([^/]+)\/cancel$/);
      if (cancelMatch && request.method === 'POST') {
        const user = auth.requireRole(request, ['attendee']);
        const bookingId = decodeURIComponent(cancelMatch[1]);
        const booking = await service.getBooking(bookingId);
        if (booking && booking.attendeeId !== user.id) {
          throw new AuthenticationError(FORBIDDEN, 'You can only manage your own bookings.');
        }
        await readJsonBody(request);
        const cancellation = await service.cancelBooking(bookingId);
        sendJson(response, 200, cancellation);
        return true;
      }

      const ticketsMatch = pathname.match(/^\/attendees\/([^/]+)\/tickets$/);
      if (ticketsMatch && request.method === 'GET') {
        const user = auth.requireRole(request, ['attendee']);
        const attendeeId = decodeURIComponent(ticketsMatch[1]);
        if (attendeeId !== user.id) {
          throw new AuthenticationError(FORBIDDEN, 'You can only access your own tickets.');
        }
        const tickets = await service.getTickets(attendeeId);
        sendJson(response, 200, { tickets });
        return true;
      }

      if (/^\/events(?:\/[^/]+)?(?:\/[^/]+)*$/.test(pathname)
        || /^\/bookings\/[^/]+/.test(pathname)
        || /^\/attendees\/[^/]+/.test(pathname)
        || pathname === '/auth/signup'
        || pathname === '/auth/login') {
        sendMethodNotAllowed(response);
        return true;
      }

      return false;
    } catch (error) {
      if (error instanceof HttpRequestError
        || error instanceof DomainError
        || error instanceof AuthenticationError) {
        sendJson(response, mapDomainErrorToStatus(error), toErrorResponse(error));
        return true;
      }
      sendJson(response, 500, {
        error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
      });
      return true;
    }
  };
}

function sendMethodNotAllowed(response) {
  response.writeHead(405, { allow: 'GET, POST, PATCH', 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }));
}
