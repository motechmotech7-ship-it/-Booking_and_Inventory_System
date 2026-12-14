export function createSystemClock() {
  return Object.freeze({
    now: () => Date.now(),
  });
}

export function createFakeClock(initialTimestamp = 0) {
  if (!Number.isSafeInteger(initialTimestamp)) {
    throw new TypeError('Initial clock timestamp must be a safe integer.');
  }
  let timestamp = initialTimestamp;

  return {
    now: () => timestamp,
    advance(milliseconds) {
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
        throw new TypeError('Clock advance must be a non-negative safe integer.');
      }
      timestamp += milliseconds;
      if (!Number.isSafeInteger(timestamp)) {
        throw new RangeError('Clock timestamp is outside the safe integer range.');
      }
      return timestamp;
    },
  };
}

export function timestampToISOString(timestamp) {
  if (!Number.isSafeInteger(timestamp)) {
    throw new TypeError('Timestamp must be a safe integer.');
  }
  return new Date(timestamp).toISOString();
}
