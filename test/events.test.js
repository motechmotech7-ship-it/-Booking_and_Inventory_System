import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterEvents,
  mergeSort,
  searchEvents,
  sortEventsByDate,
  sortEventsByPrice,
  sortEventsByTitle,
} from '../src/domain/events.js';
import { INVALID_ARGUMENT } from '../src/domain/errors.js';

const events = [
  { id: '1', title: 'JavaScript Conference', venue: 'Tech Hall', date: '2026-10-12', city: 'London', price: 4500 },
  { id: '2', title: 'Design Forum', venue: 'Central Arena', date: '2026-10-12', city: 'London', price: 3000 },
  { id: '3', title: 'Autumn Expo', venue: 'Tech Hall', date: '2026-11-02', city: 'Manchester', price: 2500 },
];

// Acceptance: searching an empty event list returns no matches.
test('search and merge sort handle an empty list', () => {
  assert.deepEqual(searchEvents([], 'Tech'), []);
  assert.deepEqual(filterEvents([], { city: 'London' }), []);
  assert.deepEqual(mergeSort([], (left, right) => left - right), []);
});

// Acceptance: searching and sorting a one-item list returns that item unchanged.
test('search and merge sort handle one item', () => {
  assert.deepEqual(searchEvents([events[0]], 'JavaScript'), [events[0]]);
  assert.deepEqual(mergeSort([events[0]], sortEventsByDate), [events[0]]);
});

// Acceptance: already-sorted input remains sorted and its order is preserved.
test('merge sort handles already sorted input', () => {
  const values = [1, 2, 3, 4];
  assert.deepEqual(mergeSort(values, (left, right) => left - right), [1, 2, 3, 4]);
});

// Acceptance: reversed input is put into ascending comparator order.
test('merge sort handles reversed input', () => {
  const values = [4, 3, 2, 1];
  assert.deepEqual(mergeSort(values, (left, right) => left - right), [1, 2, 3, 4]);
});

// Acceptance: equal comparator values retain original relative order, proving stability.
test('merge sort preserves duplicate and equal-key order', () => {
  const records = [
    { id: 'first', date: '2026-10-12' },
    { id: 'second', date: '2026-10-12' },
    { id: 'third', date: '2026-10-11' },
  ];

  const sorted = mergeSort(records, (left, right) => left.date.localeCompare(right.date));

  assert.deepEqual(sorted.map((record) => record.id), ['third', 'first', 'second']);
  assert.deepEqual(records.map((record) => record.id), ['first', 'second', 'third']);
});

// Acceptance: title and venue search is case-insensitive and matches mixed-case text.
test('searches event title and venue without case sensitivity', () => {
  assert.deepEqual(searchEvents(events, 'TECH'), [events[0], events[2]]);
  assert.deepEqual(searchEvents(events, 'design'), [events[1]]);
});

// Acceptance: Unicode text and uppercase queries are matched consistently.
test('search handles unicode and uppercase text', () => {
  const unicodeEvents = [
    { title: 'Café Ópera', venue: 'Zürich Hall', date: '2026-10-12', city: 'Zürich', price: 2000 },
  ];

  assert.deepEqual(searchEvents(unicodeEvents, 'CAFÉ'), [unicodeEvents[0]]);
  assert.deepEqual(searchEvents(unicodeEvents, 'ZÜRICH'), [unicodeEvents[0]]);
});

// Acceptance: date, city and maximum-cent-price filters combine and return matching events.
test('filters by date range, city and maximum whole-cent price', () => {
  assert.deepEqual(filterEvents(events, {
    startDate: '2026-10-01',
    endDate: '2026-10-31',
    city: 'london',
    maxPrice: 4000,
  }), [events[1]]);
});

// Acceptance: an event priced exactly at the maximum boundary is included.
test('includes events at the maximum price boundary', () => {
  assert.deepEqual(filterEvents(events, { maxPrice: 3000 }), [events[1], events[2]]);
});

// Acceptance: prices above the boundary are excluded and decimal prices are invalid.
test('rejects prices above the boundary and rejects decimal prices', () => {
  assert.deepEqual(filterEvents(events, { maxPrice: 2500 }), [events[2]]);
  assert.throws(
    () => filterEvents([{ ...events[0], price: 45.5 }], {}),
    (error) => error.code === INVALID_ARGUMENT,
  );
});

// Acceptance: merge sort does not mutate the original event array.
test('merge sort does not mutate input arrays', () => {
  const original = [...events];
  const sorted = sortEventsByDate(events);

  assert.deepEqual(events, original);
  assert.notEqual(sorted, events);
});

// Acceptance: event sorting is available by date, price and title.
test('sorts events by date, price and title', () => {
  assert.deepEqual(sortEventsByDate(events).map((event) => event.id), ['1', '2', '3']);
  assert.deepEqual(sortEventsByPrice(events).map((event) => event.id), ['3', '2', '1']);
  assert.deepEqual(sortEventsByTitle(events).map((event) => event.id), ['3', '2', '1']);
});
