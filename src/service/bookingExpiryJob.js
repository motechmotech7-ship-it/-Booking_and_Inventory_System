export const BOOKING_EXPIRY_INTERVAL_MS = 1000;

export function startBookingExpiryJob(
  ticketingService,
  {
    clock,
    intervalMs = BOOKING_EXPIRY_INTERVAL_MS,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    onError = (error) => console.error('Booking expiry job failed:', error),
  } = {},
) {
  if (!ticketingService || typeof ticketingService.expireBookings !== 'function') {
    throw new TypeError('Booking expiry job requires a ticketing service.');
  }
  if (!clock || typeof clock.now !== 'function') {
    throw new TypeError('Booking expiry job requires a Clock with now().');
  }
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1) {
    throw new TypeError('Booking expiry interval must be a positive safe integer.');
  }

  let stopped = false;
  let running = false;
  let interval;
  const runOnce = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const now = clock.now();
      if (!Number.isSafeInteger(now)) {
        throw new TypeError('Clock now() must return a safe integer timestamp.');
      }
      await ticketingService.expireBookings(now);
    } finally {
      running = false;
    }
  };
  interval = setIntervalFn(() => {
    return runOnce().catch(onError);
  }, intervalMs);
  interval?.unref?.();

  return Object.freeze({
    runOnce,
    stop() {
      if (stopped) return;
      stopped = true;
      clearIntervalFn(interval);
    },
  });
}
