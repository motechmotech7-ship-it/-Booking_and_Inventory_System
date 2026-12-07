import { DomainError, INVALID_ARGUMENT } from './errors.js';

function assertIdentifier(identifier, name) {
  if (typeof identifier !== 'string' || identifier.length === 0) {
    throw new DomainError(INVALID_ARGUMENT, `${name} must be a non-empty string`);
  }
}

export function createWaitlistQueue() {
  const queuesByItemId = new Map();
  const peopleByItemId = new Map();

  function getQueue(itemId) {
    return queuesByItemId.get(itemId) ?? [];
  }

  function join(itemId, personId) {
    assertIdentifier(itemId, 'Item ID');
    assertIdentifier(personId, 'Person ID');

    let people = peopleByItemId.get(itemId);
    if (!people) {
      people = new Set();
      peopleByItemId.set(itemId, people);
    }

    if (people.has(personId)) {
      return false;
    }

    people.add(personId);
    let queue = queuesByItemId.get(itemId);
    if (!queue) {
      queue = [];
      queuesByItemId.set(itemId, queue);
    }
    queue.push(personId);
    return true;
  }

  function leave(itemId, personId) {
    assertIdentifier(itemId, 'Item ID');
    assertIdentifier(personId, 'Person ID');

    const people = peopleByItemId.get(itemId);
    if (!people || !people.delete(personId)) {
      return false;
    }

    const queue = queuesByItemId.get(itemId);
    queue.splice(queue.indexOf(personId), 1);
    if (queue.length === 0) {
      queuesByItemId.delete(itemId);
      peopleByItemId.delete(itemId);
    }
    return true;
  }

  function promote(itemId) {
    assertIdentifier(itemId, 'Item ID');

    const queue = queuesByItemId.get(itemId);
    if (!queue || queue.length === 0) {
      return null;
    }

    const personId = queue.shift();
    const people = peopleByItemId.get(itemId);
    people.delete(personId);
    if (queue.length === 0) {
      queuesByItemId.delete(itemId);
      peopleByItemId.delete(itemId);
    }
    return personId;
  }

  function has(itemId, personId) {
    assertIdentifier(itemId, 'Item ID');
    assertIdentifier(personId, 'Person ID');
    return peopleByItemId.get(itemId)?.has(personId) ?? false;
  }

  function getEntries() {
    return Array.from(queuesByItemId, ([itemId, queue]) => [itemId, [...queue]]);
  }

  return { join, leave, promote, has, getEntries, size: (itemId) => getQueue(itemId).length };
}
