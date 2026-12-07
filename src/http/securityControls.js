const DEFAULT_LIMITS = Object.freeze({
  general: Object.freeze({ max: 120, windowMs: 60_000 }),
  login: Object.freeze({ max: 10, windowMs: 15 * 60_000 }),
  scan: Object.freeze({ max: 30, windowMs: 60_000 }),
});

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
});

function requestLimitGroup(request, pathname) {
  if (request.method === 'POST' && pathname === '/auth/login') return 'login';
  if (request.method === 'POST' && /^\/events\/[^/]+\/scan$/.test(pathname)) return 'scan';
  return 'general';
}

function clientAddress(request) {
  return request.socket?.remoteAddress ?? 'unknown';
}

export function createRateLimiter({
  clock,
  limits = DEFAULT_LIMITS,
  getClientIp = clientAddress,
  maxBuckets = 100_000,
} = {}) {
  if (!clock || typeof clock.now !== 'function') {
    throw new TypeError('Rate limiter requires a Clock with now().');
  }
  const buckets = new Map();
  let requestsSinceCleanup = 0;

  return function checkRateLimit(request, pathname) {
    const now = clock.now();
    if (!Number.isSafeInteger(now)) {
      throw new TypeError('Clock now() must return a safe integer timestamp.');
    }

    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 256 || buckets.size >= maxBuckets) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
      requestsSinceCleanup = 0;
      if (buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
    }

    const group = requestLimitGroup(request, pathname);
    const limit = limits[group] ?? limits.general;
    if (!limit || !Number.isSafeInteger(limit.max) || limit.max < 1
      || !Number.isSafeInteger(limit.windowMs) || limit.windowMs < 1) {
      throw new TypeError(`Invalid rate-limit configuration for ${group}.`);
    }
    const key = `${group}:${getClientIp(request)}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + limit.windowMs };
      buckets.set(key, bucket);
    }
    if (bucket.count >= limit.max) {
      return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    }
    bucket.count += 1;
    return null;
  };
}
