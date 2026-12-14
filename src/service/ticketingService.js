import { randomUUID } from 'node:crypto';
import { filterEvents, searchEvents, sortEventsByDate } from '../domain/events.js';
import {
  DomainError,
  INVALID_ARGUMENT,
  EVENT_NOT_FOUND,
  TICKET_TIER_NOT_FOUND,
  SOLD_OUT,
  BOOKING_NOT_FOUND,
  INVALID_STATE_TRANSITION,
  PAYMENT_FAILED,
  PAYMENT_AMOUNT_MISMATCH,
  BOOKING_ALREADY_CANCELLED,
  FORBIDDEN,
  ALREADY_WAITLISTED,
  WAITLIST_OFFER_EXPIRED,
} from '../domain/errors.js';
import { BOOKING_ACTIONS, transitionBookingState } from '../domain/bookingLifecycle.js';
import { createSystemClock, timestampToISOString } from '../clock.js';
import { calculateRefundCents, validateEventStartAt } from '../domain/refundPolicy.js';
import { createTicketPayload, verifyTicketPayload } from '../security/ticketSigning.js';

export const WAITLIST_OFFER_DURATION_MS = 60 * 1000;
const BOOKING_HOLD_DURATION_MS = 15 * 60 * 1000;

function assertText(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(INVALID_ARGUMENT, `${name} must be a non-empty string`);
  }
  return value.trim();
}

function assertIntegerCents(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError(INVALID_ARGUMENT, `${name} must be a non-negative integer number of cents`);
  }
}

function assertPositiveQuantity(value, name = 'Quantity') {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new DomainError(INVALID_ARGUMENT, `${name} must be a positive integer`);
  }
}

function unknownResource(code, message) {
  throw new DomainError(code, message);
}

export function createTicketingService(
  repositories,
  { paymentProcessor, clock = createSystemClock(), ticketSecret = process.env.AUTH_SECRET } = {},
) {
  if (!clock || typeof clock.now !== 'function') {
    throw new TypeError('Ticketing service requires a Clock with now().');
  }
  const payment = paymentProcessor ?? mockPayment;

  async function createEvent(input, ownerId) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new DomainError(INVALID_ARGUMENT, 'Event body must be an object');
    }
    const title = assertText(input.title, 'Title');
    const venue = assertText(input.venue, 'Venue');
    const city = assertText(input.city, 'City');
    const startAt = assertText(input.startAt, 'Event start');
    validateEventStartAt(startAt);
    if (input.price !== undefined) assertIntegerCents(input.price, 'Price');

    return repositories.events.save({
      id: randomUUID(),
      title,
      venue,
      city,
      date: startAt.slice(0, 10),
      startAt,
      price: input.price ?? 0,
      status: 'draft',
      ownerId,
    });
  }

  async function requireEventOwner(eventId, ownerId) {
    const event = await repositories.events.findById(eventId);
    if (!event) unknownResource(EVENT_NOT_FOUND, `Event not found: ${eventId}`);
    if (!ownerId || event.ownerId !== ownerId) {
      throw new DomainError(FORBIDDEN, 'You can only manage events you own.');
    }
    return event;
  }

  async function editEvent(eventId, input, ownerId) {
    const event = await requireEventOwner(eventId, ownerId);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new DomainError(INVALID_ARGUMENT, 'Event body must be an object');
    }

    const next = { ...event };
    for (const [field, name] of [['title', 'Title'], ['venue', 'Venue'], ['city', 'City']]) {
      if (input[field] !== undefined) next[field] = assertText(input[field], name);
    }
    if (input.startAt !== undefined) {
      next.startAt = assertText(input.startAt, 'Event start');
      validateEventStartAt(next.startAt);
      next.date = next.startAt.slice(0, 10);
    }
    if (input.price !== undefined) {
      assertIntegerCents(input.price, 'Price');
      next.price = input.price;
    }
    return repositories.events.save(next);
  }

  async function publishEvent(eventId, ownerId) {
    const event = await requireEventOwner(eventId, ownerId);
    if (event.status === 'published') {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Event is already published');
    }
    return repositories.events.save({ ...event, status: 'published' });
  }

  async function createTicketTier(eventId, input, ownerId) {
    const event = await requireEventOwner(eventId, ownerId);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new DomainError(INVALID_ARGUMENT, 'Ticket tier body must be an object');
    }

    const name = assertText(input.name, 'Tier name');
    assertIntegerCents(input.price, 'Price');
    assertPositiveQuantity(input.quantity);

    const tier = {
      id: randomUUID(),
      eventId,
      name,
      price: input.price,
      quantity: input.quantity,
      remaining: input.quantity,
    };
    return repositories.ticketTiers.save(tier);
  }

  async function searchEvents(query = {}) {
    const events = await repositories.events.list((event) => event.status === 'published');
    const textEvents = searchEventsByText(events, query.text);
    const filtered = filterEvents(textEvents, {
      startDate: query.startDate,
      endDate: query.endDate,
      city: query.city,
      maxPrice: query.maxPrice,
    });
    const tiers = await repositories.ticketTiers.list();
    return sortEventsByDate(filtered).map(({ ownerId, ...event }) => ({
      ...event,
      description: '',
      category: 'Live event',
      art: 'ideas',
      artBackground: '#577c74',
      artShape: '#e8d2a4',
      ticketTiers: tiers.filter((tier) => tier.eventId === event.id),
    }));
  }

  async function getOrganizerEvents(organizerId) {
    const events = await repositories.events.list((event) => event.ownerId === organizerId);
    const tiers = await repositories.ticketTiers.list();
    return sortEventsByDate(events).map(({ ownerId, ...event }) => ({
      ...event,
      ticketTiers: tiers.filter((tier) => tier.eventId === event.id),
    }));
  }

  async function bookTickets(eventId, input) {
    const now = await refreshWaitlistOffers();
    const event = await repositories.events.findById(eventId);
    if (!event) unknownResource(EVENT_NOT_FOUND, `Event not found: ${eventId}`);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new DomainError(INVALID_ARGUMENT, 'Booking body must be an object');
    }

    const attendeeId = assertText(input.attendeeId, 'Attendee ID');
    const ticketTierId = assertText(input.ticketTierId, 'Ticket tier ID');
    assertPositiveQuantity(input.quantity);

    const tier = await repositories.ticketTiers.findById(ticketTierId);
    if (!tier || tier.eventId !== eventId) {
      unknownResource(TICKET_TIER_NOT_FOUND, `Ticket tier not found: ${ticketTierId}`);
    }
    const amount = tier.price * input.quantity;
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new DomainError(INVALID_ARGUMENT, 'Booking amount is outside the safe integer range');
    }
    const booking = {
      id: randomUUID(),
      eventId,
      attendeeId,
      ticketTierId,
      quantity: input.quantity,
      amount,
      status: 'held',
      expiresAt: timestampToISOString(now + BOOKING_HOLD_DURATION_MS),
    };
    const savedBooking = await repositories.bookings.createWithTicketReservation(booking);
    if (!savedBooking) {
      throw new DomainError(SOLD_OUT, 'No tickets remain for the requested tier');
    }
    return savedBooking;
  }

  async function payBooking(bookingId, input) {
    await refreshWaitlistOffers();
    const booking = await repositories.bookings.findById(bookingId);
    if (!booking) unknownResource(BOOKING_NOT_FOUND, `Booking not found: ${bookingId}`);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new DomainError(INVALID_ARGUMENT, 'Payment body must be an object');
    }

    if (booking.status !== 'held') {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Payment is not allowed from this booking state');
    }
    assertIntegerCents(input.amount, 'Payment amount');
    if (input.amount !== booking.amount) {
      throw new DomainError(PAYMENT_AMOUNT_MISMATCH, 'Payment amount does not match booking amount');
    }
    const card = assertText(input.card, 'Card');
    const paymentResult = await payment({ card, amount: input.amount, bookingId });
    if (!paymentResult.success) {
      throw new DomainError(PAYMENT_FAILED, paymentResult.message ?? 'Payment was declined');
    }

    const now = assertClockNow();
    const result = await repositories.bookings.markPaidWithPayment({
      id: randomUUID(),
      bookingId,
      amount: input.amount,
      status: 'paid',
      method: 'mock-ngn',
    }, timestampToISOString(now));
    if (!result) {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Payment is not allowed after the booking hold expires.');
    }
    return result;
  }

  async function cancelBooking(bookingId) {
    const now = await refreshWaitlistOffers();
    const booking = await repositories.bookings.findById(bookingId);
    if (!booking) unknownResource(BOOKING_NOT_FOUND, `Booking not found: ${bookingId}`);
    if (booking.status === 'cancelled') {
      throw new DomainError(BOOKING_ALREADY_CANCELLED, `Booking has already been cancelled: ${bookingId}`);
    }
    if (booking.status !== 'held' && booking.status !== 'paid') {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Booking cannot be cancelled from this state');
    }
    const event = await repositories.events.findById(booking.eventId);
    if (!event) unknownResource(EVENT_NOT_FOUND, `Event not found: ${booking.eventId}`);
    const eventStart = validateEventStartAt(event.startAt);
    const refundAmount = calculateRefundCents(booking.amount, eventStart, now);
    const result = await repositories.bookings.cancelWithRefund(
      bookingId,
      refundAmount,
      timestampToISOString(now),
      timestampToISOString(now + WAITLIST_OFFER_DURATION_MS),
    );
    if (!result) {
      throw new DomainError(
        BOOKING_ALREADY_CANCELLED,
        `Booking has already been cancelled: ${bookingId}`,
      );
    }
    return { booking: result.booking, refund: result.refund };
  }

  function assertClockNow() {
    const now = clock.now();
    if (!Number.isSafeInteger(now)) {
      throw new TypeError('Clock now() must return a safe integer timestamp.');
    }
    return now;
  }

  async function refreshWaitlistOffers() {
    const now = assertClockNow();
    await repositories.bookings.processExpiredBookings(
      timestampToISOString(now),
      timestampToISOString(now + WAITLIST_OFFER_DURATION_MS),
    );
    return now;
  }

  async function expireBookings(now = assertClockNow()) {
    if (!Number.isSafeInteger(now)) {
      throw new TypeError('Expiry timestamp must be a safe integer.');
    }
    return repositories.bookings.processExpiredBookings(
      timestampToISOString(now),
      timestampToISOString(now + WAITLIST_OFFER_DURATION_MS),
    );
  }

  async function joinWaitlist(eventId, input) {
    await refreshWaitlistOffers();
    const event = await repositories.events.findById(eventId);
    if (!event) unknownResource(EVENT_NOT_FOUND, `Event not found: ${eventId}`);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new DomainError(INVALID_ARGUMENT, 'Waitlist body must be an object');
    }
    const attendeeId = assertText(input.attendeeId, 'Attendee ID');
    const ticketTierId = assertText(input.ticketTierId, 'Ticket tier ID');
    assertPositiveQuantity(input.quantity);
    const tier = await repositories.ticketTiers.findById(ticketTierId);
    if (!tier || tier.eventId !== eventId) {
      unknownResource(TICKET_TIER_NOT_FOUND, `Ticket tier not found: ${ticketTierId}`);
    }
    if (!Number.isSafeInteger(tier.price * input.quantity)) {
      throw new DomainError(INVALID_ARGUMENT, 'Waitlist amount is outside the safe integer range');
    }
    const queue = await repositories.ticketWaitlist.findByTier(ticketTierId);
    if (tier.remaining > 0 && queue.length === 0) {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Tickets are still available for this tier.');
    }
    const entry = await repositories.ticketWaitlist.join({
      ticketTierId,
      attendeeId,
      quantity: input.quantity,
    });
    if (!entry) {
      throw new DomainError(ALREADY_WAITLISTED, 'You are already on this ticket tier waitlist.');
    }
    return entry;
  }

  async function acceptWaitlistOffer(bookingId, attendeeId) {
    const now = await refreshWaitlistOffers();
    const booking = await repositories.bookings.findById(bookingId);
    if (!booking) unknownResource(BOOKING_NOT_FOUND, `Booking not found: ${bookingId}`);
    if (booking.attendeeId !== attendeeId) {
      throw new DomainError(FORBIDDEN, 'You can only manage your own waitlist offers.');
    }
    if (booking.status === 'expired') {
      throw new DomainError(WAITLIST_OFFER_EXPIRED, 'This ticket offer has expired.');
    }
    if (booking.status !== 'waitlist_offered') {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Booking does not have an active waitlist offer.');
    }
    const result = await repositories.bookings.acceptWaitlistOffer(
      bookingId,
      attendeeId,
      timestampToISOString(now),
      timestampToISOString(now + BOOKING_HOLD_DURATION_MS),
      timestampToISOString(now + WAITLIST_OFFER_DURATION_MS),
    );
    if (!result || result.expired) {
      throw new DomainError(WAITLIST_OFFER_EXPIRED, 'This ticket offer has expired.');
    }
    return result.booking;
  }

  async function declineWaitlistOffer(bookingId, attendeeId) {
    const now = await refreshWaitlistOffers();
    const booking = await repositories.bookings.findById(bookingId);
    if (!booking) unknownResource(BOOKING_NOT_FOUND, `Booking not found: ${bookingId}`);
    if (booking.attendeeId !== attendeeId) {
      throw new DomainError(FORBIDDEN, 'You can only manage your own waitlist offers.');
    }
    if (booking.status === 'expired') {
      throw new DomainError(WAITLIST_OFFER_EXPIRED, 'This ticket offer has expired.');
    }
    const result = await repositories.bookings.declineWaitlistOffer(
      bookingId,
      attendeeId,
      timestampToISOString(now),
      timestampToISOString(now + WAITLIST_OFFER_DURATION_MS),
    );
    if (!result) {
      throw new DomainError(INVALID_STATE_TRANSITION, 'Booking does not have an active waitlist offer.');
    }
    return result.booking;
  }

  async function getBooking(bookingId) {
    await refreshWaitlistOffers();
    return repositories.bookings.findById(bookingId);
  }

  async function getEventBookings(eventId, organizerId) {
    await requireEventOwner(eventId, organizerId);
    return repositories.bookings.list((booking) => booking.eventId === eventId);
  }

  async function assignStaff(eventId, organizerId, staffId) {
    await requireEventOwner(eventId, organizerId);
    const staff = await repositories.users.findById(staffId);
    if (!staff || staff.role !== 'staff') {
      throw new DomainError(INVALID_ARGUMENT, 'Staff account not found.');
    }
    return repositories.staffAssignments.assign(eventId, staffId, organizerId);
  }

  async function unassignStaff(eventId, organizerId, staffId) {
    await requireEventOwner(eventId, organizerId);
    return repositories.staffAssignments.remove(eventId, staffId);
  }

  async function scanTicket(eventId, qrPayload, staffId) {
    const event = await repositories.events.findById(eventId);
    if (!event) unknownResource(EVENT_NOT_FOUND, `Event not found: ${eventId}`);
    if (!ticketSecret) throw new DomainError(INVALID_ARGUMENT, 'Ticket signing is not configured.');
    if (!await repositories.staffAssignments.isAssigned(eventId, staffId)) {
      throw new DomainError(FORBIDDEN, 'You are not assigned to scan tickets for this event.');
    }

    const now = assertClockNow();
    const payload = verifyTicketPayload(qrPayload, ticketSecret, now);
    if (!payload) {
      throw new DomainError(INVALID_ARGUMENT, 'Ticket signature is invalid or the ticket has expired.');
    }
    if (payload.eventId !== eventId) {
      throw new DomainError(FORBIDDEN, 'You can only scan tickets for your assigned event.');
    }

    const booking = await repositories.bookings.findById(payload.ticketId);
    if (!booking) unknownResource(BOOKING_NOT_FOUND, `Booking not found: ${payload.ticketId}`);
    if (booking.status !== 'paid' && booking.status !== 'checked_in') {
      throw new DomainError(INVALID_STATE_TRANSITION, 'This ticket is cancelled, refunded, or not paid.');
    }
    const checkedIn = await repositories.bookings.checkIn(payload.ticketId, eventId, timestampToISOString(now));
    if (!checkedIn) {
      throw new DomainError(INVALID_STATE_TRANSITION, 'This ticket cannot be checked in.');
    }
    if (checkedIn.alreadyCheckedIn) {
      throw new DomainError(INVALID_STATE_TRANSITION, 'This ticket has already been checked in.');
    }
    return checkedIn.booking;
  }

  async function getTickets(attendeeId) {
    assertText(attendeeId, 'Attendee ID');
    await refreshWaitlistOffers();
    const bookings = await repositories.bookings.list((booking) => booking.attendeeId === attendeeId);
    const tickets = [];
    for (const booking of bookings) {
      const event = await repositories.events.findById(booking.eventId);
      const tier = await repositories.ticketTiers.findById(booking.ticketTierId);
      const qrPayload = (booking.status === 'paid' || booking.status === 'checked_in')
        && ticketSecret
        ? createTicketPayload({
            ticketId: booking.id,
            eventId: booking.eventId,
            expiresAt: event?.startAt ?? event?.date,
          }, ticketSecret)
        : null;
      tickets.push({
        bookingId: booking.id,
        eventId: booking.eventId,
        eventTitle: event?.title ?? 'Unknown event',
        eventDate: event?.date ?? '',
        venue: event?.venue ?? '',
        ticketTierId: booking.ticketTierId,
        ticketTierName: tier?.name ?? 'Unknown tier',
        quantity: booking.quantity,
        amount: booking.amount,
        status: booking.status,
        expiresAt: booking.expiresAt,
        checkInStatus: booking.status === 'checked_in' ? 'checked_in' : 'not_checked_in',
        checkedInAt: booking.checkedInAt,
        qrPayload,
      });
    }
    return tickets;
  }

  return {
    createEvent,
    editEvent,
    publishEvent,
    createTicketTier,
    searchEvents,
    getOrganizerEvents,
    bookTickets,
    joinWaitlist,
    acceptWaitlistOffer,
    declineWaitlistOffer,
    payBooking,
    expireBookings,
    cancelBooking,
    getBooking,
    getEventBookings,
    assignStaff,
    unassignStaff,
    scanTicket,
    getTickets,
  };
}

function searchEventsByText(events, text) {
  return text === undefined ? events : searchEvents(events, text);
}

export async function mockPayment({ card, amount }) {
  assertIntegerCents(amount, 'Payment amount');
  const normalizedCard = typeof card === 'string' ? card.replace(/\s/g, '') : '';
  if (normalizedCard === '4242424242424242') {
    return { success: true };
  }
  if (normalizedCard === '4000000000000002') {
    return { success: false, message: 'The mock card was declined' };
  }
  throw new DomainError(PAYMENT_FAILED, 'Unsupported mock card');
}
