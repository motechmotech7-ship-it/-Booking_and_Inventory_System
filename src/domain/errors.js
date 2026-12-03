export const INVALID_ARGUMENT = 'INVALID_ARGUMENT';
export const ITEM_NOT_FOUND = 'ITEM_NOT_FOUND';
export const SOLD_OUT = 'SOLD_OUT';
export const BOOKING_NOT_FOUND = 'BOOKING_NOT_FOUND';
export const BOOKING_ALREADY_CANCELLED = 'BOOKING_ALREADY_CANCELLED';

export class DomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}
