import {
  BOOKING_ALREADY_CANCELLED,
  BOOKING_NOT_FOUND,
  DomainError,
  INVALID_ARGUMENT,
  ITEM_NOT_FOUND,
  SOLD_OUT,
} from './errors.js';
import { createId } from './ids.js';
import { createWaitlistQueue } from './waitlistQueue.js';

function assertItemId(itemId) {
  if (typeof itemId !== 'string' || itemId.length === 0) {
    throw new DomainError(INVALID_ARGUMENT, 'Item ID must be a non-empty string');
  }
}

function assertPersonId(personId) {
  if (typeof personId !== 'string' || personId.length === 0) {
    throw new DomainError(INVALID_ARGUMENT, 'Person ID must be a non-empty string');
  }
}

function assertStock(stock) {
  if (!Number.isSafeInteger(stock) || stock < 0) {
    throw new DomainError(INVALID_ARGUMENT, 'Stock must be a non-negative safe integer');
  }
}

export function createInventory(items, state = null) {
  if (!Array.isArray(items)) {
    throw new DomainError(INVALID_ARGUMENT, 'Items must be an array');
  }

  const stockByItemId = new Map();
  const detailsByItemId = new Map();
  for (const item of items) {
    if (item === null || typeof item !== 'object') {
      throw new DomainError(INVALID_ARGUMENT, 'Each item must be an object');
    }

    assertItemId(item.id);
    assertStock(item.stock);
    if (stockByItemId.has(item.id)) {
      throw new DomainError(INVALID_ARGUMENT, `Duplicate item ID: ${item.id}`);
    }

    stockByItemId.set(item.id, item.stock);
    detailsByItemId.set(item.id, {
      name: typeof item.name === 'string' ? item.name : item.id,
      category: typeof item.category === 'string' ? item.category : 'General',
    });
  }

  const bookingsById = new Map();
  const waitlist = createWaitlistQueue();

  if (state !== null) {
    if (
      typeof state !== 'object'
      || !Array.isArray(state.bookings)
      || !Array.isArray(state.waitlists)
    ) {
      throw new DomainError(INVALID_ARGUMENT, 'Inventory state is invalid');
    }

    for (const booking of state.bookings) {
      if (booking === null || typeof booking !== 'object') {
        throw new DomainError(INVALID_ARGUMENT, 'Each saved booking must be an object');
      }
      if (typeof booking.id !== 'string' || booking.id.length === 0) {
        throw new DomainError(INVALID_ARGUMENT, 'Saved booking ID must be a non-empty string');
      }
      assertItemId(booking.itemId);
      getStock(booking.itemId);
      if (booking.status !== 'active' && booking.status !== 'cancelled') {
        throw new DomainError(INVALID_ARGUMENT, 'Saved booking status is invalid');
      }
      if (booking.personId !== undefined) {
        assertPersonId(booking.personId);
      }
      if (bookingsById.has(booking.id)) {
        throw new DomainError(INVALID_ARGUMENT, `Duplicate booking ID: ${booking.id}`);
      }
      bookingsById.set(booking.id, { ...booking });
    }

    for (const entry of state.waitlists) {
      if (!Array.isArray(entry) || entry.length !== 2 || !Array.isArray(entry[1])) {
        throw new DomainError(INVALID_ARGUMENT, 'Saved waitlist entry is invalid');
      }
      getStock(entry[0]);
      for (const personId of entry[1]) {
        if (!waitlist.join(entry[0], personId)) {
          throw new DomainError(INVALID_ARGUMENT, 'Saved waitlist contains a duplicate person');
        }
      }
    }
  }

  function createBooking(itemId, personId) {
    const booking = { id: createId(), itemId, status: 'active' };
    if (personId !== undefined) {
      booking.personId = personId;
    }
    bookingsById.set(booking.id, booking);
    return booking;
  }

  function getStock(itemId) {
    assertItemId(itemId);
    if (!stockByItemId.has(itemId)) {
      throw new DomainError(ITEM_NOT_FOUND, `Item not found: ${itemId}`);
    }
    return stockByItemId.get(itemId);
  }

  function book(itemId, personId) {
    const stock = getStock(itemId);
    if (stock === 0) {
      throw new DomainError(SOLD_OUT, `Item is sold out: ${itemId}`);
    }
    if (personId !== undefined) {
      assertPersonId(personId);
    }

    stockByItemId.set(itemId, stock - 1);
    return { ...createBooking(itemId, personId) };
  }

  function joinWaitlist(itemId, personId) {
    getStock(itemId);
    return waitlist.join(itemId, personId);
  }

  function leaveWaitlist(itemId, personId) {
    getStock(itemId);
    return waitlist.leave(itemId, personId);
  }

  function isWaitlisted(itemId, personId) {
    getStock(itemId);
    return waitlist.has(itemId, personId);
  }

  function getItems() {
    return Array.from(stockByItemId, ([id, stock]) => ({
      id,
      ...detailsByItemId.get(id),
      stock,
      waitlistCount: waitlist.size(id),
    }));
  }

  function getBookings() {
    return Array.from(bookingsById.values(), (booking) => ({ ...booking }));
  }

  function exportState() {
    return {
      items: getItems(),
      bookings: getBookings(),
      waitlists: waitlist.getEntries(),
    };
  }

  function cancel(bookingId) {
    if (typeof bookingId !== 'string' || bookingId.length === 0) {
      throw new DomainError(INVALID_ARGUMENT, 'Booking ID must be a non-empty string');
    }

    const booking = bookingsById.get(bookingId);
    if (!booking) {
      throw new DomainError(BOOKING_NOT_FOUND, `Booking not found: ${bookingId}`);
    }
    if (booking.status === 'cancelled') {
      throw new DomainError(
        BOOKING_ALREADY_CANCELLED,
        `Booking has already been cancelled: ${bookingId}`,
      );
    }

    booking.status = 'cancelled';
    const releasedStock = stockByItemId.get(booking.itemId) + 1;
    const promotedPersonId = waitlist.promote(booking.itemId);
    let promotedBooking = null;
    if (promotedPersonId === null) {
      stockByItemId.set(booking.itemId, releasedStock);
    } else {
      promotedBooking = createBooking(booking.itemId, promotedPersonId);
      stockByItemId.set(booking.itemId, releasedStock - 1);
    }
    return { ...booking, promotedBooking: promotedBooking ? { ...promotedBooking } : null };
  }

  return {
    book,
    cancel,
    getStock,
    getItems,
    getBookings,
    exportState,
    isWaitlisted,
    joinWaitlist,
    leaveWaitlist,
  };
}
