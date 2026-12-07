import { DomainError, INVALID_ARGUMENT, INVALID_STATE_TRANSITION } from './errors.js';

export const BOOKING_STATES = Object.freeze({
  HELD: 'held',
  PAID: 'paid',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  REFUNDED: 'refunded',
  WAITLIST_OFFERED: 'waitlist_offered',
  DECLINED: 'declined',
  CHECKED_IN: 'checked_in',
});

export const BOOKING_ACTIONS = Object.freeze({
  PAY: 'pay',
  EXPIRE: 'expire',
  CANCEL: 'cancel',
  REFUND: 'refund',
  OFFER_WAITLIST: 'offer_waitlist',
  ACCEPT_WAITLIST: 'accept_waitlist',
  DECLINE_WAITLIST: 'decline_waitlist',
  CHECK_IN: 'check_in',
});

const allowedTransitions = Object.freeze({
  [BOOKING_STATES.HELD]: Object.freeze({
    [BOOKING_ACTIONS.PAY]: BOOKING_STATES.PAID,
    [BOOKING_ACTIONS.EXPIRE]: BOOKING_STATES.EXPIRED,
    [BOOKING_ACTIONS.CANCEL]: BOOKING_STATES.CANCELLED,
  }),
  [BOOKING_STATES.PAID]: Object.freeze({
    [BOOKING_ACTIONS.CANCEL]: BOOKING_STATES.CANCELLED,
    [BOOKING_ACTIONS.REFUND]: BOOKING_STATES.REFUNDED,
    [BOOKING_ACTIONS.OFFER_WAITLIST]: BOOKING_STATES.WAITLIST_OFFERED,
    [BOOKING_ACTIONS.CHECK_IN]: BOOKING_STATES.CHECKED_IN,
  }),
  [BOOKING_STATES.EXPIRED]: Object.freeze({}),
  [BOOKING_STATES.CANCELLED]: Object.freeze({
    [BOOKING_ACTIONS.REFUND]: BOOKING_STATES.REFUNDED,
  }),
  [BOOKING_STATES.REFUNDED]: Object.freeze({}),
  [BOOKING_STATES.WAITLIST_OFFERED]: Object.freeze({
    [BOOKING_ACTIONS.ACCEPT_WAITLIST]: BOOKING_STATES.HELD,
    [BOOKING_ACTIONS.EXPIRE]: BOOKING_STATES.EXPIRED,
    [BOOKING_ACTIONS.DECLINE_WAITLIST]: BOOKING_STATES.DECLINED,
  }),
  [BOOKING_STATES.DECLINED]: Object.freeze({}),
  [BOOKING_STATES.CHECKED_IN]: Object.freeze({
    [BOOKING_ACTIONS.CANCEL]: BOOKING_STATES.CANCELLED,
  }),
});

export function transitionBookingState(state, action) {
  if (typeof state !== 'string' || !Object.hasOwn(allowedTransitions, state)) {
    throw new DomainError(INVALID_ARGUMENT, 'Unknown booking state');
  }
  if (typeof action !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, 'Booking action must be a string');
  }

  const nextState = allowedTransitions[state][action];
  if (nextState === undefined) {
    throw new DomainError(
      INVALID_STATE_TRANSITION,
      `Action ${action} is not allowed from state ${state}`,
    );
  }

  return nextState;
}
