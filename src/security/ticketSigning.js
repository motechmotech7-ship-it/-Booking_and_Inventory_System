import { createHmac, timingSafeEqual } from 'node:crypto';

function encodeBase64Url(value) {
  return Buffer.from(value).toString('base64url');
}

function decodeBase64Url(value) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

export function createTicketPayload({ ticketId, eventId, expiresAt }, secret) {
  if (!ticketId || !eventId || !expiresAt || !secret) {
    throw new TypeError('Ticket ID, event ID, expiry, and signing secret are required.');
  }
  const payload = encodeBase64Url(JSON.stringify({ ticketId, eventId, expiresAt }));
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyTicketPayload(signedPayload, secret, nowMs) {
  if (typeof signedPayload !== 'string' || !signedPayload.includes('.')) {
    return null;
  }

  const parts = signedPayload.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  const [payload, signature] = parts;
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    return null;
  }

  try {
    const value = JSON.parse(decodeBase64Url(payload));
    if (!value.ticketId || !value.eventId || !value.expiresAt) return null;
    const expiresMs = Date.parse(value.expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return null;
    return value;
  } catch {
    return null;
  }
}
