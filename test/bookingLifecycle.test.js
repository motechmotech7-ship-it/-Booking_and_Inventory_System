import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOKING_ACTIONS,
  BOOKING_STATES,
  transitionBookingState,
} from '../src/domain/bookingLifecycle.js';
import { INVALID_ARGUMENT, INVALID_STATE_TRANSITION } from '../src/domain/errors.js';

test('allows held bookings to be paid, expire, or cancel', () => {
  assert.equal(transitionBookingState(BOOKING_STATES.HELD, BOOKING_ACTIONS.PAY), BOOKING_STATES.PAID);
  assert.equal(transitionBookingState(BOOKING_STATES.HELD, BOOKING_ACTIONS.EXPIRE), BOOKING_STATES.EXPIRED);
  assert.equal(transitionBookingState(BOOKING_STATES.HELD, BOOKING_ACTIONS.CANCEL), BOOKING_STATES.CANCELLED);
});

test('allows paid bookings to progress to check-in or post-booking states', () => {
  assert.equal(transitionBookingState(BOOKING_STATES.PAID, BOOKING_ACTIONS.CHECK_IN), BOOKING_STATES.CHECKED_IN);
  assert.equal(transitionBookingState(BOOKING_STATES.PAID, BOOKING_ACTIONS.CANCEL), BOOKING_STATES.CANCELLED);
  assert.equal(transitionBookingState(BOOKING_STATES.PAID, BOOKING_ACTIONS.REFUND), BOOKING_STATES.REFUNDED);
});

test('handles waitlist offers and acceptance', () => {
  assert.equal(
    transitionBookingState(BOOKING_STATES.PAID, BOOKING_ACTIONS.OFFER_WAITLIST),
    BOOKING_STATES.WAITLIST_OFFERED,
  );
  assert.equal(
    transitionBookingState(BOOKING_STATES.WAITLIST_OFFERED, BOOKING_ACTIONS.ACCEPT_WAITLIST),
    BOOKING_STATES.HELD,
  );
  assert.equal(
    transitionBookingState(BOOKING_STATES.WAITLIST_OFFERED, BOOKING_ACTIONS.DECLINE_WAITLIST),
    BOOKING_STATES.DECLINED,
  );
  assert.equal(
    transitionBookingState(BOOKING_STATES.WAITLIST_OFFERED, BOOKING_ACTIONS.EXPIRE),
    BOOKING_STATES.EXPIRED,
  );
});

test('rejects illegal transitions with a coded error', () => {
  assert.throws(
    () => transitionBookingState(BOOKING_STATES.HELD, BOOKING_ACTIONS.REFUND),
    (error) => error.code === INVALID_STATE_TRANSITION,
  );
  assert.throws(
    () => transitionBookingState(BOOKING_STATES.EXPIRED, BOOKING_ACTIONS.PAY),
    (error) => error.code === INVALID_STATE_TRANSITION,
  );
});

test('rejects unknown states and actions with INVALID_ARGUMENT', () => {
  assert.throws(
    () => transitionBookingState('unknown', BOOKING_ACTIONS.PAY),
    (error) => error.code === INVALID_ARGUMENT,
  );
  assert.throws(
    () => transitionBookingState(BOOKING_STATES.PAID, 42),
    (error) => error.code === INVALID_ARGUMENT,
  );
});
