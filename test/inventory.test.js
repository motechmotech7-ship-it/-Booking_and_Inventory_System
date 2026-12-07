import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOKING_ALREADY_CANCELLED,
  BOOKING_NOT_FOUND,
  INVALID_ARGUMENT,
  ITEM_NOT_FOUND,
  SOLD_OUT,
} from '../src/domain/errors.js';
import { createInventory } from '../src/domain/inventory.js';

test('booking reduces stock and returns a unique active booking', () => {
  const inventory = createInventory([{ id: 'item-1', stock: 2 }]);

  const firstBooking = inventory.book('item-1');
  const secondBooking = inventory.book('item-1');

  assert.equal(inventory.getStock('item-1'), 0);
  assert.equal(firstBooking.status, 'active');
  assert.equal(secondBooking.status, 'active');
  assert.notEqual(firstBooking.id, secondBooking.id);
});

test('booking a sold-out item throws SOLD_OUT without changing stock', () => {
  const inventory = createInventory([{ id: 'item-1', stock: 0 }]);

  assert.throws(() => inventory.book('item-1'), (error) => error.code === SOLD_OUT);
  assert.equal(inventory.getStock('item-1'), 0);
});

test('cancelling restores stock when nobody is waiting', () => {
  const inventory = createInventory([{ id: 'item-1', stock: 1 }]);
  const booking = inventory.book('item-1');

  const cancelledBooking = inventory.cancel(booking.id);

  assert.equal(cancelledBooking.status, 'cancelled');
  assert.equal(cancelledBooking.promotedBooking, null);
  assert.equal(inventory.getStock('item-1'), 1);
});

test('cancelling an unknown booking throws BOOKING_NOT_FOUND', () => {
  const inventory = createInventory([{ id: 'item-1', stock: 1 }]);

  assert.throws(() => inventory.cancel('missing'), (error) => error.code === BOOKING_NOT_FOUND);
});

test('cancelling the same booking twice throws BOOKING_ALREADY_CANCELLED', () => {
  const inventory = createInventory([{ id: 'item-1', stock: 1 }]);
  const booking = inventory.book('item-1');
  inventory.cancel(booking.id);

  assert.throws(
    () => inventory.cancel(booking.id),
    (error) => error.code === BOOKING_ALREADY_CANCELLED,
  );
  assert.equal(inventory.getStock('item-1'), 1);
});

test('unknown items throw ITEM_NOT_FOUND', () => {
  const inventory = createInventory([]);

  assert.throws(() => inventory.book('missing'), (error) => error.code === ITEM_NOT_FOUND);
  assert.throws(() => inventory.getStock('missing'), (error) => error.code === ITEM_NOT_FOUND);
  assert.throws(
    () => inventory.joinWaitlist('missing', 'person-1'),
    (error) => error.code === ITEM_NOT_FOUND,
  );
});

test('invalid inventory and booking arguments throw INVALID_ARGUMENT', () => {
  assert.throws(() => createInventory(null), (error) => error.code === INVALID_ARGUMENT);
  assert.throws(
    () => createInventory([{ id: 'item-1', stock: -1 }]),
    (error) => error.code === INVALID_ARGUMENT,
  );
  assert.throws(
    () => createInventory([{ id: 'item-1', stock: 0 }, { id: 'item-1', stock: 1 }]),
    (error) => error.code === INVALID_ARGUMENT,
  );
  assert.throws(() => createInventory([null]), (error) => error.code === INVALID_ARGUMENT);

  const inventory = createInventory([{ id: 'item-1', stock: 1 }]);
  assert.throws(() => inventory.book(''), (error) => error.code === INVALID_ARGUMENT);
  assert.throws(() => inventory.cancel(''), (error) => error.code === INVALID_ARGUMENT);
});

test('waitlist promotion creates a booking and keeps stock allocated', () => {
  const inventory = createInventory([{ id: 'item-1', stock: 1 }]);
  const booking = inventory.book('item-1');
  inventory.joinWaitlist('item-1', 'person-1');

  const cancelledBooking = inventory.cancel(booking.id);

  assert.equal(cancelledBooking.promotedBooking.personId, 'person-1');
  assert.equal(cancelledBooking.promotedBooking.status, 'active');
  assert.equal(inventory.getStock('item-1'), 0);
});

test('separate items have independent stock and waitlists', () => {
  const inventory = createInventory([
    { id: 'item-1', stock: 1 },
    { id: 'item-2', stock: 1 },
  ]);
  const booking = inventory.book('item-1');
  inventory.joinWaitlist('item-1', 'person-1');
  inventory.joinWaitlist('item-2', 'person-2');

  const cancelledBooking = inventory.cancel(booking.id);

  assert.equal(cancelledBooking.promotedBooking.personId, 'person-1');
  assert.equal(inventory.getStock('item-1'), 0);
  assert.equal(inventory.getStock('item-2'), 1);
});

test('inventory snapshots restore bookings and preserve FIFO waitlist order', () => {
  const inventory = createInventory([
    { id: 'item-1', name: 'Camera', category: 'Photo', stock: 1 },
  ]);
  const booking = inventory.book('item-1', 'owner');
  inventory.joinWaitlist('item-1', 'first');
  inventory.joinWaitlist('item-1', 'second');
  const snapshot = inventory.exportState();
  const restored = createInventory(snapshot.items, snapshot);

  assert.equal(restored.getStock('item-1'), 0);
  assert.equal(restored.isWaitlisted('item-1', 'first'), true);
  assert.equal(restored.getBookings()[0].id, booking.id);
  const firstPromotion = restored.cancel(booking.id).promotedBooking;
  assert.equal(firstPromotion.personId, 'first');
  assert.equal(restored.cancel(firstPromotion.id).promotedBooking.personId, 'second');
});
