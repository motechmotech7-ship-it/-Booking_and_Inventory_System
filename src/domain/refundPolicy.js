import { DomainError, INVALID_ARGUMENT } from './errors.js';

export const REFUND_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;
export const REFUND_PERCENT = 80;

const START_AT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/;

export function validateEventStartAt(value) {
  if (typeof value !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, 'Event start must be an ISO-8601 datetime with an explicit offset.');
  }
  const match = value.match(START_AT_PATTERN);
  if (!match) {
    throw new DomainError(INVALID_ARGUMENT, 'Event start must be an ISO-8601 datetime with an explicit offset.');
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, offset, , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const daysInMonth = [
    31,
    (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
  ][month - 1];
  if (!daysInMonth || day < 1 || day > daysInMonth
    || hour > 23 || minute > 59 || second > 59) {
    throw new DomainError(INVALID_ARGUMENT, 'Event start is not a valid ISO-8601 datetime.');
  }
  if (offset !== 'Z') {
    const offsetHours = Number(offsetHourText);
    const offsetMinutes = Number(offsetMinuteText);
    if (offsetHours > 14 || offsetMinutes > 59 || (offsetHours === 14 && offsetMinutes !== 0)) {
      throw new DomainError(INVALID_ARGUMENT, 'Event start has an invalid UTC offset.');
    }
  }
  const timestamp = Date.parse(value);
  if (!Number.isSafeInteger(timestamp)) {
    throw new DomainError(INVALID_ARGUMENT, 'Event start is not a valid ISO-8601 datetime.');
  }
  return timestamp;
}

export function calculateRefundCents(amountCents, eventStartTimestamp, nowTimestamp) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0
    || !Number.isSafeInteger(eventStartTimestamp)
    || !Number.isSafeInteger(nowTimestamp)) {
    throw new DomainError(INVALID_ARGUMENT, 'Refund inputs must be valid integer cents and timestamps.');
  }

  const timeUntilStart = eventStartTimestamp - nowTimestamp;
  if (timeUntilStart < REFUND_THRESHOLD_MS) return 0;

  const wholeHundreds = Math.floor(amountCents / 100);
  const remainingCents = amountCents % 100;
  return wholeHundreds * REFUND_PERCENT
    + Math.floor((remainingCents * REFUND_PERCENT + 50) / 100);
}
