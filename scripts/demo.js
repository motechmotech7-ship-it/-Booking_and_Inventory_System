import { createInventory } from '../src/domain/inventory.js';
import { SOLD_OUT } from '../src/domain/errors.js';

const inventory = createInventory([
  { id: 'item-1', stock: 1 },
  { id: 'item-2', stock: 1 },
]);

console.log('1. Book two items');
const firstBooking = inventory.book('item-1');
console.log(`Booked item-1: ${firstBooking.id}`);
const secondBooking = inventory.book('item-2');
console.log(`Booked item-2: ${secondBooking.id}`);

console.log('\n2. Attempt to book item-1 again');
try {
  inventory.book('item-1');
} catch (error) {
  if (error.code !== SOLD_OUT) {
    throw error;
  }
  console.log(`Booking failed as expected: ${error.code}`);
}

console.log('\n3. Join the item-1 waitlist and cancel its booking');
inventory.joinWaitlist('item-1', 'person-1');
console.log('person-1 joined the item-1 waitlist');
const cancellation = inventory.cancel(firstBooking.id);
console.log(`Cancelled booking: ${firstBooking.id}`);
console.log(`Promoted waitlisted person: ${cancellation.promotedBooking.personId}`);
console.log(`Remaining item-1 stock: ${inventory.getStock('item-1')}`);
console.log(`The other booking remains active: ${secondBooking.id}`);
