import test from 'node:test';
import assert from 'node:assert/strict';
import { INVALID_ARGUMENT } from '../src/domain/errors.js';
import { createWaitlistQueue } from '../src/domain/waitlistQueue.js';

test('promotes people in first-in-first-out order', () => {
  const queue = createWaitlistQueue();
  queue.join('item-1', 'person-1');
  queue.join('item-1', 'person-2');
  queue.join('item-1', 'person-3');

  assert.equal(queue.promote('item-1'), 'person-1');
  assert.equal(queue.promote('item-1'), 'person-2');
  assert.equal(queue.promote('item-1'), 'person-3');
});

test('does not add the same person to an item queue twice', () => {
  const queue = createWaitlistQueue();

  assert.equal(queue.join('item-1', 'person-1'), true);
  assert.equal(queue.join('item-1', 'person-1'), false);
  assert.equal(queue.size('item-1'), 1);
});

test('leaves a queue without disturbing the remaining order', () => {
  const queue = createWaitlistQueue();
  queue.join('item-1', 'person-1');
  queue.join('item-1', 'person-2');
  queue.join('item-1', 'person-3');

  assert.equal(queue.leave('item-1', 'person-2'), true);
  assert.equal(queue.leave('item-1', 'person-2'), false);
  assert.equal(queue.promote('item-1'), 'person-1');
  assert.equal(queue.promote('item-1'), 'person-3');
});

test('empty queues promote null and safely allow further joins', () => {
  const queue = createWaitlistQueue();

  assert.equal(queue.promote('item-1'), null);
  assert.equal(queue.leave('item-1', 'person-1'), false);
  assert.equal(queue.join('item-1', 'person-1'), true);
  assert.equal(queue.promote('item-1'), 'person-1');
  assert.equal(queue.promote('item-1'), null);
});

test('validates item and person identifiers', () => {
  const queue = createWaitlistQueue();

  assert.throws(() => queue.join('', 'person-1'), (error) => error.code === INVALID_ARGUMENT);
  assert.throws(() => queue.join('item-1', ''), (error) => error.code === INVALID_ARGUMENT);
  assert.throws(() => queue.leave('item-1', ''), (error) => error.code === INVALID_ARGUMENT);
  assert.throws(() => queue.promote(''), (error) => error.code === INVALID_ARGUMENT);
});
