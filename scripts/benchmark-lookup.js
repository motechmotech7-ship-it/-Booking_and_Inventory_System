import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const sizes = [100, 1_000, 10_000, 50_000];
const rounds = 3;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function measure(lookup, expectedBooking, iterations) {
  let matches = 0;
  const start = performance.now();
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    if (lookup() === expectedBooking) {
      matches += 1;
    }
  }
  const elapsed = performance.now() - start;
  assert.equal(matches, iterations, 'Every lookup should find the expected booking');
  return (elapsed * 1_000) / iterations;
}

console.log('Lookup benchmark (median microseconds per lookup; target is last in array)');
console.log('size\tlookups\tArray.find\tMap.get\tMap speedup');

for (const size of sizes) {
  const bookings = Array.from({ length: size }, (_, index) => ({
    id: `booking-${index}`,
  }));
  const bookingsById = new Map(bookings.map((booking) => [booking.id, booking]));
  const expectedBooking = bookings[size - 1];
  const targetId = expectedBooking.id;
  const iterations = Math.max(100, Math.ceil(500_000 / size));
  const arrayLookup = () => bookings.find((booking) => booking.id === targetId);
  const mapLookup = () => bookingsById.get(targetId);

  assert.equal(arrayLookup(), expectedBooking);
  assert.equal(mapLookup(), expectedBooking);

  const warmupIterations = Math.min(iterations, 25);
  measure(arrayLookup, expectedBooking, warmupIterations);
  measure(mapLookup, expectedBooking, warmupIterations);

  const arrayTimings = [];
  const mapTimings = [];
  for (let round = 0; round < rounds; round += 1) {
    arrayTimings.push(measure(arrayLookup, expectedBooking, iterations));
    mapTimings.push(measure(mapLookup, expectedBooking, iterations));
  }

  const arrayMicros = median(arrayTimings);
  const mapMicros = median(mapTimings);
  console.log(
    `${size}\t${iterations}\t${arrayMicros.toFixed(3)} µs\t${mapMicros.toFixed(3)} µs\t${(arrayMicros / mapMicros).toFixed(1)}x`,
  );
}
