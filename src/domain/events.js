import { DomainError, INVALID_ARGUMENT } from './errors.js';

function assertEventsArray(events) {
  if (!Array.isArray(events)) {
    throw new DomainError(INVALID_ARGUMENT, 'Events must be an array');
  }
}

function assertEventField(event, field) {
  if (event === null || typeof event !== 'object' || typeof event[field] !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, `Event ${field} must be a string`);
  }
}

function assertPrice(price) {
  if (!Number.isSafeInteger(price) || price < 0) {
    throw new DomainError(INVALID_ARGUMENT, 'Price must be a non-negative integer number of cents');
  }
}

export function searchEvents(events, text) {
  assertEventsArray(events);
  if (typeof text !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, 'Search text must be a string');
  }

  const query = text.toLocaleLowerCase();
  return events.filter((event) => {
    assertEventField(event, 'title');
    assertEventField(event, 'venue');
    return event.title.toLocaleLowerCase().includes(query)
      || event.venue.toLocaleLowerCase().includes(query);
  });
}

export function filterEvents(events, filters = {}) {
  assertEventsArray(events);
  if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new DomainError(INVALID_ARGUMENT, 'Filters must be an object');
  }

  const {
    startDate,
    endDate,
    city,
    maxPrice,
  } = filters;

  if (startDate !== undefined && typeof startDate !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, 'Start date must be a string');
  }
  if (endDate !== undefined && typeof endDate !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, 'End date must be a string');
  }
  if (city !== undefined && typeof city !== 'string') {
    throw new DomainError(INVALID_ARGUMENT, 'City must be a string');
  }
  if (maxPrice !== undefined) {
    assertPrice(maxPrice);
  }

  return events.filter((event) => {
    assertEventField(event, 'date');
    assertEventField(event, 'city');
    if (!Number.isSafeInteger(event.price) || event.price < 0) {
      throw new DomainError(INVALID_ARGUMENT, 'Event price must be a non-negative integer number of cents');
    }

    if (startDate !== undefined && event.date < startDate) {
      return false;
    }
    if (endDate !== undefined && event.date > endDate) {
      return false;
    }
    if (city !== undefined && event.city.toLocaleLowerCase() !== city.toLocaleLowerCase()) {
      return false;
    }
    if (maxPrice !== undefined && event.price > maxPrice) {
      return false;
    }
    return true;
  });
}

export function mergeSort(values, comparator) {
  assertEventsArray(values);
  if (typeof comparator !== 'function') {
    throw new DomainError(INVALID_ARGUMENT, 'Comparator must be a function');
  }

  function sort(items) {
    if (items.length < 2) {
      return [...items];
    }

    const middle = Math.floor(items.length / 2);
    const left = sort(items.slice(0, middle));
    const right = sort(items.slice(middle));
    const merged = [];
    let leftIndex = 0;
    let rightIndex = 0;

    while (leftIndex < left.length && rightIndex < right.length) {
      if (comparator(left[leftIndex], right[rightIndex]) <= 0) {
        merged.push(left[leftIndex]);
        leftIndex += 1;
      } else {
        merged.push(right[rightIndex]);
        rightIndex += 1;
      }
    }

    return merged.concat(left.slice(leftIndex), right.slice(rightIndex));
  }

  return sort(values);
}

export function compareEventsByDate(left, right) {
  assertEventField(left, 'date');
  assertEventField(right, 'date');
  return left.date.localeCompare(right.date);
}

export function compareEventsByPrice(left, right) {
  if (!Number.isSafeInteger(left.price) || left.price < 0
      || !Number.isSafeInteger(right.price) || right.price < 0) {
    throw new DomainError(INVALID_ARGUMENT, 'Event price must be a non-negative integer number of cents');
  }
  return left.price - right.price;
}

export function compareEventsByTitle(left, right) {
  assertEventField(left, 'title');
  assertEventField(right, 'title');
  return left.title.localeCompare(right.title);
}

export function sortEventsByDate(events) {
  return mergeSort(events, compareEventsByDate);
}

export function sortEventsByPrice(events) {
  return mergeSort(events, compareEventsByPrice);
}

export function sortEventsByTitle(events) {
  return mergeSort(events, compareEventsByTitle);
}
