import test from 'node:test';
import assert from 'node:assert/strict';
import { createTicketPayload, verifyTicketPayload } from '../src/security/ticketSigning.js';

const secret = 'a sufficiently long ticket signing secret';
const payload = {
  ticketId: 'ticket-1',
  eventId: 'event-1',
  expiresAt: '2027-01-01T18:00:00.000Z',
};

test('signed ticket payload round trips and rejects tampering', () => {
  const signed = createTicketPayload(payload, secret);
  assert.deepEqual(
    verifyTicketPayload(signed, secret, Date.parse('2026-12-13T00:00:00.000Z')),
    payload,
  );

  const tampered = `${signed.slice(0, -1)}${signed.endsWith('a') ? 'b' : 'a'}`;
  assert.equal(
    verifyTicketPayload(tampered, secret, Date.parse('2026-12-13T00:00:00.000Z')),
    null,
  );
});

test('signed ticket payload rejects an expired ticket', () => {
  const signed = createTicketPayload(payload, secret);
  assert.equal(
    verifyTicketPayload(signed, secret, Date.parse(payload.expiresAt)),
    null,
  );
});
