let session = null;

export class ApiError extends Error {
  constructor(message, { code = 'API_ERROR', status = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function getCurrentUser() {
  return session?.user ? { ...session.user } : null;
}

export function clearSession() {
  session = null;
}

async function request(path, { method = 'GET', body, authenticated = true } = {}) {
  const headers = new Headers({ accept: 'application/json' });
  if (body !== undefined) headers.set('content-type', 'application/json');
  if (authenticated && session?.token) {
    headers.set('authorization', `Bearer ${session.token}`);
  }

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
    });
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new ApiError('The server returned an invalid response.', {
      code: 'INVALID_RESPONSE',
      status: response.status,
    });
  }

  if (response.status === 401 && authenticated) {
    clearSession();
    if (typeof window !== 'undefined' && !window.location.hash.startsWith('#/login')) {
      window.location.hash = '/login';
    }
  }
  if (!response.ok) {
    const error = result?.error;
    throw new ApiError(error?.message ?? 'The request could not be completed.', {
      code: error?.code ?? 'API_ERROR',
      status: response.status,
    });
  }
  return result;
}

export async function login(credentials) {
  const result = await request('/auth/login', {
    method: 'POST',
    body: credentials,
    authenticated: false,
  });
  session = { token: result.token, user: result.user };
  return getCurrentUser();
}

export async function signup(account) {
  const result = await request('/auth/signup', {
    method: 'POST',
    body: account,
    authenticated: false,
  });
  session = { token: result.token, user: result.user };
  return getCurrentUser();
}

export async function logout() {
  clearSession();
}

export async function searchEvents(query = {}) {
  const params = new URLSearchParams();
  for (const key of ['text', 'city', 'startDate', 'endDate']) {
    if (typeof query[key] === 'string' && query[key].trim()) {
      params.set(key, query[key].trim());
    }
  }
  if (Number.isSafeInteger(query.maxPrice)) {
    params.set('maxPrice', String(query.maxPrice));
  }
  const suffix = params.size > 0 ? `?${params}` : '';
  const { events } = await request(`/events${suffix}`, { authenticated: false });
  return typeof query.category === 'string' && query.category
    ? events.filter((event) => event.category?.toLocaleLowerCase() === query.category.toLocaleLowerCase())
    : events;
}

export async function bookTickets(eventId, input) {
  if (!session?.user || session.user.role !== 'attendee') {
    throw new ApiError('Sign in with an attendee account to book tickets.', {
      code: 'FORBIDDEN',
      status: session ? 403 : 401,
    });
  }
  const { booking } = await request(`/events/${encodeURIComponent(eventId)}/bookings`, {
    method: 'POST',
    body: {
      attendeeId: session.user.id,
      ticketTierId: input.ticketTierId,
      quantity: input.quantity,
    },
  });
  return booking;
}

export async function joinWaitlist(eventId, input) {
  if (!session?.user || session.user.role !== 'attendee') {
    throw new ApiError('Sign in with an attendee account to join the waitlist.', {
      code: 'FORBIDDEN',
      status: session ? 403 : 401,
    });
  }
  const { entry } = await request(`/events/${encodeURIComponent(eventId)}/waitlist`, {
    method: 'POST',
    body: {
      ticketTierId: input.ticketTierId,
      quantity: input.quantity,
    },
  });
  return entry;
}

export async function acceptWaitlistOffer(bookingId) {
  const { booking } = await request(
    `/bookings/${encodeURIComponent(bookingId)}/waitlist/accept`,
    { method: 'POST', body: {} },
  );
  return booking;
}

export async function declineWaitlistOffer(bookingId) {
  const { booking } = await request(
    `/bookings/${encodeURIComponent(bookingId)}/waitlist/decline`,
    { method: 'POST', body: {} },
  );
  return booking;
}

export async function payBooking(bookingId, input) {
  return request(`/bookings/${encodeURIComponent(bookingId)}/payments`, {
    method: 'POST',
    body: input,
  });
}

export async function cancelBooking(bookingId) {
  return request(`/bookings/${encodeURIComponent(bookingId)}/cancel`, {
    method: 'POST',
    body: {},
  });
}

export async function getMyTickets() {
  if (!session?.user || session.user.role !== 'attendee') {
    throw new ApiError('Sign in with an attendee account to view tickets.', {
      code: 'FORBIDDEN',
      status: session ? 403 : 401,
    });
  }
  const { tickets } = await request(`/attendees/${encodeURIComponent(session.user.id)}/tickets`);
  return tickets;
}

export async function getOrganizerEvents() {
  const { events } = await request('/organizer/events');
  return events;
}

export async function getEventBookings(eventId) {
  const { bookings } = await request(`/events/${encodeURIComponent(eventId)}/bookings`);
  return bookings;
}

export async function createEvent(input) {
  const { event } = await request('/events', { method: 'POST', body: input });
  return event;
}

export async function updateEvent(eventId, input) {
  const { event } = await request(`/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: input,
  });
  return event;
}

export async function publishEvent(eventId) {
  const { event } = await request(`/events/${encodeURIComponent(eventId)}/publish`, {
    method: 'POST',
    body: {},
  });
  return event;
}

export async function createTicketTier(eventId, input) {
  const { ticketTier } = await request(`/events/${encodeURIComponent(eventId)}/ticket-tiers`, {
    method: 'POST',
    body: input,
  });
  return ticketTier;
}

export async function assignStaff(eventId, staffId) {
  return request(`/events/${encodeURIComponent(eventId)}/staff/${encodeURIComponent(staffId)}`, {
    method: 'PUT',
  });
}

export async function unassignStaff(eventId, staffId) {
  return request(`/events/${encodeURIComponent(eventId)}/staff/${encodeURIComponent(staffId)}`, {
    method: 'DELETE',
  });
}

export async function scanTicket(eventId, bookingId) {
  const { booking } = await request(`/events/${encodeURIComponent(eventId)}/scan`, {
    method: 'POST',
    body: { bookingId },
  });
  return booking;
}
