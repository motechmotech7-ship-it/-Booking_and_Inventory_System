import {
  assignStaff,
  acceptWaitlistOffer,
  bookTickets,
  cancelBooking,
  createEvent,
  createTicketTier,
  getEventBookings,
  getCurrentUser,
  getMyTickets,
  getOrganizerEvents,
  joinWaitlist,
  login,
  logout,
  payBooking,
  publishEvent,
  scanTicket,
  searchEvents,
  signup,
  updateEvent,
  unassignStaff,
  declineWaitlistOffer,
} from './api.js';
import { formatMoney } from './formatMoney.js';

const app = document.querySelector('#app');
const navigation = document.querySelector('#main-navigation');
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});
const holdStorageKey = 'gather-checkout';
let activeTimer = null;
let expiryRedirect = null;
let listState = { text: '', city: '', category: '', sort: 'date' };
let hasRenderedRoute = false;
let routeVersion = 0;

function updateNavigation() {
  const user = getCurrentUser();
  const links = [['Explore events', '#/events']];
  if (!user) {
    links.push(['Sign in', '#/login']);
  } else if (user.role === 'attendee') {
    links.push(['My tickets', '#/tickets']);
    links.push(['Sign out', '#/logout']);
  } else if (user.role === 'organizer') {
    links.push(['Organizer dashboard', '#/organizer']);
    links.push(['Sign out', '#/logout']);
  } else if (user.role === 'staff') {
    links.push(['Scan tickets', '#/scan']);
    links.push(['Sign out', '#/logout']);
  }
  navigation.replaceChildren(...links.map(([label, href]) => {
    return makeLink(label, href, 'header-link');
  }));
}

function showLoading(message = 'Loading…') {
  const status = element('p', 'loading-state', message);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  app.replaceChildren(status);
}

function showError(error, backHref = '#/events') {
  if (error?.status === 401) return;
  renderMessage('We could not load this page', error?.message ?? 'Please try again.', backHref);
}

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function formatEventDate(date) {
  return dateFormatter.format(new Date(`${date}T12:00:00`));
}

function makeButton(text, className, action) {
  const button = element('button', className, text);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

function makeLink(text, href, className = '') {
  const link = element('a', className, text);
  link.href = href;
  return link;
}

function setFieldError(input, errorNode, message) {
  errorNode.textContent = message;
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
}

function clearTimer() {
  if (activeTimer !== null) window.clearInterval(activeTimer);
  if (expiryRedirect !== null) window.clearTimeout(expiryRedirect);
  activeTimer = null;
  expiryRedirect = null;
}

function routeParts() {
  const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return parts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return '';
    }
  });
}

function navigate(path) {
  window.location.hash = `/${path}`;
}

function focusHeading() {
  const heading = app.querySelector('h1');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
}

function makeFilterLabel(labelText, control) {
  const label = element('label', 'filter-control');
  label.append(element('span', 'field-label', labelText), control);
  return label;
}

function updateListState(form) {
  const data = new FormData(form);
  listState = {
    text: String(data.get('text') ?? '').trim(),
    city: String(data.get('city') ?? ''),
    category: String(data.get('category') ?? ''),
    sort: String(data.get('sort') ?? 'date'),
  };
}

function sortEvents(events, sort) {
  const sorted = [...events];
  if (sort === 'title') {
    sorted.sort((a, b) => a.title.localeCompare(b.title));
  } else if (sort === 'price-low' || sort === 'price-high') {
    const direction = sort === 'price-low' ? 1 : -1;
    sorted.sort((a, b) => {
      const aPrice = Math.min(...a.ticketTiers.map((tier) => tier.price));
      const bPrice = Math.min(...b.ticketTiers.map((tier) => tier.price));
      return direction * (aPrice - bPrice);
    });
  } else {
    sorted.sort((a, b) => a.date.localeCompare(b.date));
  }
  return sorted;
}

function makeEventCard(event, index) {
  const article = element('article', 'event-card');
  const art = element('div', 'event-art');
  art.dataset.art = event.art;
  art.style.setProperty('--art-bg', event.artBackground);
  art.style.setProperty('--art-shape', event.artShape);
  art.setAttribute('aria-hidden', 'true');
  art.append(element('span', 'art-shape'));

  const details = element('div', 'event-details');
  details.append(
    element('p', 'event-date', `${formatEventDate(event.date)} · ${event.city}`),
    element('h2', 'event-title', event.title),
    element('p', 'event-location', `${event.venue} · ${event.description}`),
  );
  const lowestPrice = Math.min(...event.ticketTiers.map((tier) => tier.price));
  const availability = event.ticketTiers.reduce((sum, tier) => sum + tier.remaining, 0);
  const footer = element('div', 'event-card-footer');
  footer.append(
    element('p', 'event-price', `From ${formatMoney(lowestPrice)}`),
    element('p', 'event-availability', `${availability} tickets available`),
  );
  details.append(footer);

  const link = makeLink(`View event ${event.title}`, `#/event/${encodeURIComponent(event.id)}`, 'text-link');
  link.setAttribute('aria-label', `View details and tickets for ${event.title}`);
  details.append(link);
  article.append(art, details);
  article.setAttribute('aria-posinset', String(index + 1));
  return article;
}

async function renderList(shouldFocusHeading = true, version = routeVersion) {
  showLoading('Loading events…');
  const allEvents = await searchEvents();
  if (version !== routeVersion) return;
  const events = await searchEvents({
    text: listState.text,
    city: listState.city,
  });
  if (version !== routeVersion) return;
  const shownEvents = sortEvents(events.filter((event) => (
    !listState.category || event.category?.toLocaleLowerCase() === listState.category.toLocaleLowerCase()
  )), listState.sort);

  const section = element('section', 'events-section');
  section.setAttribute('aria-labelledby', 'events-title');
  const intro = element('div', 'section-heading');
  const introCopy = element('div');
  introCopy.append(
    element('p', 'eyebrow', 'Make room for a good time'),
    element('h1', '', 'Find your people.'),
  );
  intro.append(introCopy, element('p', 'section-intro', 'Good plans, no guesswork.'));

  const form = element('form', 'filters');
  form.setAttribute('role', 'search');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    updateListState(form);
    try {
      await renderList(false, routeVersion);
      app.querySelector('#event-search')?.focus();
    } catch (error) {
      showError(error);
    }
  });

  const search = document.createElement('input');
  search.type = 'search';
  search.id = 'event-search';
  search.name = 'text';
  search.value = listState.text;
  search.placeholder = 'Event, venue or keyword';
  search.setAttribute('aria-describedby', 'search-hint');
  form.append(makeFilterLabel('Search events', search));
  const searchHint = element('span', 'sr-only', 'Search by event title, description, venue or city.');
  searchHint.id = 'search-hint';
  form.append(searchHint);

  const city = document.createElement('select');
  city.id = 'event-city';
  city.name = 'city';
  const allCities = document.createElement('option');
  allCities.value = '';
  allCities.textContent = 'All cities';
  city.append(allCities);
  [...new Set(allEvents.map((event) => event.city))].sort().forEach((value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    city.append(option);
  });
  city.value = listState.city;
  form.append(makeFilterLabel('Filter by city', city));

  const category = document.createElement('select');
  category.id = 'event-category';
  category.name = 'category';
  const allCategories = document.createElement('option');
  allCategories.value = '';
  allCategories.textContent = 'All categories';
  category.append(allCategories);
  [...new Set(allEvents.map((event) => event.category).filter(Boolean))].sort().forEach((value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    category.append(option);
  });
  category.value = listState.category;
  form.append(makeFilterLabel('Filter by category', category));

  const sort = document.createElement('select');
  sort.id = 'event-sort';
  sort.name = 'sort';
  [
    ['date', 'Soonest first'],
    ['title', 'Event name'],
    ['price-low', 'Price: low to high'],
    ['price-high', 'Price: high to low'],
  ].forEach(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    sort.append(option);
  });
  sort.value = listState.sort;
  form.append(makeFilterLabel('Sort events', sort));

  const submit = element('button', 'filter-button', 'Apply filters');
  submit.type = 'submit';
  form.append(submit);

  const results = element('p', 'results-count', `${shownEvents.length} ${shownEvents.length === 1 ? 'event' : 'events'} found`);
  results.setAttribute('aria-live', 'polite');
  const grid = element('div', 'event-grid');
  grid.setAttribute('role', 'list');
  shownEvents.forEach((event, index) => {
    const card = makeEventCard(event, index);
    card.setAttribute('role', 'listitem');
    grid.append(card);
  });

  section.append(intro, form, results, grid);
  if (shownEvents.length === 0) {
    const empty = element('p', 'empty-state', 'No events match these filters. Try another search.');
    empty.setAttribute('role', 'status');
    section.append(empty);
  }
  app.replaceChildren(section);
  if (shouldFocusHeading) focusHeading();
}

function makeDetailArt(event) {
  const art = element('div', 'detail-art');
  art.style.setProperty('--art-bg', event.artBackground);
  art.style.setProperty('--art-shape', event.artShape);
  art.dataset.art = event.art;
  art.setAttribute('aria-hidden', 'true');
  art.append(element('span', 'art-shape'));
  return art;
}

function makeTierRow(tier, eventId, index, state) {
  const row = element('div', 'tier-row');
  const copy = element('div', 'tier-copy');
  copy.append(
    element('h3', '', tier.name),
    element('p', 'tier-price', formatMoney(tier.price)),
    element('p', 'tier-availability', tier.remaining > 0
      ? `${tier.remaining} ${tier.remaining === 1 ? 'ticket' : 'tickets'} available`
      : 'Sold out'),
  );

  const input = document.createElement('input');
  input.type = 'number';
  input.inputMode = 'numeric';
  input.min = '0';
  input.max = String(tier.remaining);
  input.step = '1';
  input.value = String(state.quantities[tier.id] ?? 0);
  input.id = `quantity-${index}`;
  input.name = `quantity-${tier.id}`;
  input.disabled = tier.remaining === 0;
  input.setAttribute('aria-describedby', `quantity-hint-${index} quantity-error-${index}`);
  const label = element('label', 'quantity-label');
  label.htmlFor = input.id;
  label.append(element('span', 'field-label', `Tickets for ${tier.name}`), input);

  const hint = element('span', 'field-hint', `Choose 0 to ${tier.remaining} tickets.`);
  hint.id = `quantity-hint-${index}`;
  const error = element('span', 'field-error');
  error.id = `quantity-error-${index}`;
  error.setAttribute('aria-live', 'polite');
  input.setAttribute('aria-invalid', 'false');
  input.addEventListener('input', () => {
    const value = input.value === '' ? NaN : Number(input.value);
    let message = '';
    if (!Number.isSafeInteger(value)) message = 'Enter a whole number of tickets.';
    else if (value < 0 || value > tier.remaining) {
      message = `Choose between 0 and ${tier.remaining}.`;
    }
    setFieldError(input, error, message);
    state.quantities[tier.id] = Number.isSafeInteger(value) ? value : 0;
    updateTotal(state);
  });

  const quantityBox = element('div', 'quantity-box');
  quantityBox.append(label, hint, error);
  row.append(copy, quantityBox);
  row.dataset.tierId = tier.id;
  row.dataset.eventId = eventId;
  return row;
}

function updateTotal(state) {
  const totalNode = app.querySelector('#ticket-total');
  const continueButton = app.querySelector('#continue-checkout');
  const errorNode = app.querySelector('#selection-error');
  const rows = [...app.querySelectorAll('.tier-row')];
  let total = 0;
  let count = 0;
  let invalid = false;
  rows.forEach((row) => {
    const input = row.querySelector('input[type="number"]');
    const tier = state.event.ticketTiers.find((item) => item.id === row.dataset.tierId);
    const quantity = input.value === '' ? NaN : Number(input.value);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > tier.remaining) {
      invalid = true;
      return;
    }
    total += quantity * tier.price;
    count += quantity;
  });
  totalNode.textContent = formatMoney(total);
  errorNode.textContent = '';
  continueButton.disabled = invalid || count === 0;
  state.total = total;
  state.count = count;
}

async function renderDetail(eventId, shouldFocus = true, version = routeVersion) {
  showLoading('Loading event details…');
  const event = (await searchEvents()).find((item) => item.id === eventId);
  if (version !== routeVersion) return;
  if (!event) {
    renderMessage('Event not found', 'This event may no longer be available.', '#/events');
    return;
  }

  const section = element('section', 'detail-section');
  const back = makeLink('← All events', '#/events', 'back-link');
  const panel = element('article', 'detail-panel');
  const info = element('div', 'detail-info');
  info.append(
    makeDetailArt(event),
    element('p', 'eyebrow', event.category ?? 'Live event'),
    element('p', 'event-date', `${formatEventDate(event.date)} · ${event.city}`),
    element('h1', '', event.title),
    element('p', 'detail-description', event.description || 'Join us for a one-of-a-kind live experience.'),
    element('p', 'event-location', `At ${event.venue}, ${event.city}`),
  );

  const state = { event, quantities: {}, total: 0, count: 0 };
  const selection = element('form', 'ticket-selection');
  selection.setAttribute('aria-labelledby', 'ticket-selection-title');
  const selectionHeading = element('h2', '', 'Choose your tickets');
  selectionHeading.id = 'ticket-selection-title';
  selection.append(selectionHeading);
  const tierList = element('div', 'tier-list');
  event.ticketTiers.forEach((tier, index) => {
    tierList.append(makeTierRow(tier, event.id, index, state));
  });
  const soldOutTiers = event.ticketTiers.filter((tier) => tier.remaining === 0);
  const waitlistSection = element('section', 'waitlist-section');
  if (soldOutTiers.length > 0) {
    waitlistSection.append(
      element('h3', '', 'Join the waitlist'),
      element('p', 'field-hint', 'Offers go to the longest-waiting party and last one minute.'),
    );
    soldOutTiers.forEach((tier) => {
      const row = element('form', 'waitlist-form');
      const partySize = makeLabeledInput(
        `waitlist-quantity-${tier.id}`,
        `Party size for ${tier.name}`,
        'number',
      );
      partySize.input.min = '1';
      partySize.input.step = '1';
      partySize.input.value = '1';
      const message = element('p', 'booking-message');
      message.setAttribute('role', 'status');
      const join = element('button', 'secondary-button', `Join ${tier.name} waitlist`);
      join.type = 'submit';
      const currentUser = getCurrentUser();
      if (currentUser?.role !== 'attendee') {
        partySize.input.disabled = true;
        join.disabled = true;
        message.textContent = 'Sign in with an attendee account to join.';
      }
      row.append(partySize.label, partySize.error, join, message);
      row.addEventListener('submit', async (joinEvent) => {
        joinEvent.preventDefault();
        const quantity = Number(partySize.input.value);
        const error = !Number.isSafeInteger(quantity) || quantity < 1
          ? 'Enter a whole number of tickets greater than zero.'
          : '';
        setFieldError(partySize.input, partySize.error, error);
        if (error || join.disabled) return;
        join.disabled = true;
        join.textContent = 'Joining…';
        try {
          const entry = await joinWaitlist(event.id, {
            ticketTierId: tier.id,
            quantity,
          });
          message.textContent = `You are number ${entry.position + 1} in this tier’s waitlist.`;
        } catch (joinError) {
          message.textContent = joinError.message;
          message.className = 'booking-message error';
          join.disabled = false;
          join.textContent = `Join ${tier.name} waitlist`;
        }
      });
      waitlistSection.append(row);
    });
  }
  const totalRow = element('div', 'total-row');
  totalRow.append(element('span', '', 'Total'));
  totalRow.append(element('strong', '', formatMoney(0)));
  totalRow.lastElementChild.id = 'ticket-total';
  totalRow.lastElementChild.setAttribute('aria-live', 'polite');
  totalRow.lastElementChild.setAttribute('aria-atomic', 'true');
  const selectionError = element('p', 'field-error');
  selectionError.id = 'selection-error';
  selectionError.setAttribute('role', 'alert');
  const user = getCurrentUser();
  const attendeeNotice = element('p', 'field-hint',
    user?.role === 'attendee'
      ? `Booking as ${user.email}.`
      : 'Sign in with an attendee account to book tickets.');
  const signInLink = user?.role === 'attendee' ? null : makeLink('Sign in to book', '#/login', 'text-link');

  const submit = element('button', 'filter-button', 'Hold selected tickets');
  submit.type = 'submit';
  submit.id = 'continue-checkout';
  submit.disabled = true;
  const message = element('p', 'booking-message');
  message.id = 'hold-error';
  message.setAttribute('role', 'alert');
  selection.setAttribute('aria-describedby', 'selection-error hold-error');
  selection.append(tierList);
  if (soldOutTiers.length > 0) selection.append(waitlistSection);
  selection.append(totalRow, selectionError, attendeeNotice);
  if (signInLink) selection.append(signInLink);
  selection.append(submit, message);
  if (user?.role !== 'attendee') submit.disabled = true;

  selection.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const currentUser = getCurrentUser();
    if (!currentUser || currentUser.role !== 'attendee') {
      navigate('login');
      return;
    }
    if (state.count < 1 || submit.disabled) {
      selectionError.textContent = 'Choose at least one available ticket.';
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Holding tickets…';
    message.textContent = '';
    const held = [];
    try {
      for (const tier of event.ticketTiers) {
        const quantity = Number(state.quantities[tier.id] ?? 0);
        if (quantity > 0) {
          const booking = await bookTickets(event.id, {
            ticketTierId: tier.id,
            quantity,
          });
          held.push({ ...booking, ticketTierName: tier.name });
        }
      }
      const holdGroup = {
        eventId: event.id,
        eventTitle: event.title,
        eventDate: event.date,
        venue: event.venue,
        attendeeName: currentUser.email,
        bookings: held,
        expiresAt: held.reduce((earliest, booking) => (
          Date.parse(booking.expiresAt) < Date.parse(earliest) ? booking.expiresAt : earliest
        ), held[0].expiresAt),
        total: held.reduce((sum, booking) => sum + booking.amount, 0),
      };
      if (!Number.isSafeInteger(holdGroup.total)) {
        throw new Error('The checkout total is outside the safe integer range.');
      }
      sessionStorage.setItem(holdStorageKey, JSON.stringify(holdGroup));
      navigate('checkout');
    } catch (error) {
      const releases = await Promise.allSettled(held.map((booking) => cancelBooking(booking.id)));
      const releaseFailed = releases.some((result) => result.status === 'rejected');
      message.textContent = releaseFailed
        ? `${error.message ?? 'Could not hold all selected tickets.'} Some seats could not be released; please contact support.`
        : error.message ?? 'Could not hold all selected tickets. Please try again.';
      message.className = 'booking-message error';
      submit.disabled = false;
      submit.textContent = 'Hold selected tickets';
    }
  });

  panel.append(info, selection);
  section.append(back, panel);
  app.replaceChildren(section);
  updateTotal(state);
  if (shouldFocus) focusHeading();
}

function renderMessage(title, message, backHref, shouldFocus = true) {
  const section = element('section', 'message-page');
  section.append(
    element('h1', '', title),
    element('p', '', message),
    makeLink('Back to events', backHref, 'text-link'),
  );
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

function loadHoldGroup() {
  const saved = sessionStorage.getItem(holdStorageKey);
  if (!saved) return null;
  try {
    const group = JSON.parse(saved);
    if (!group || !Array.isArray(group.bookings) || !Number.isSafeInteger(group.total)) return null;
    return group;
  } catch {
    return null;
  }
}

function storeHoldGroup(group) {
  sessionStorage.setItem(holdStorageKey, JSON.stringify(group));
}

function renderSummary(group) {
  const summary = element('section', 'checkout-summary');
  summary.setAttribute('aria-labelledby', 'summary-title');
  summary.append(
    element('h2', '', 'Your tickets'),
    element('p', 'summary-event-title', group.eventTitle),
    element('p', 'event-date', `${formatEventDate(group.eventDate)} · ${group.venue}`),
    element('p', 'attendee-summary', `Booking for ${group.attendeeName}`),
  );
  summary.firstElementChild.id = 'summary-title';
  group.bookings.forEach((booking) => {
    const line = element('p', 'summary-line');
    const eventTier = element('span', '', `${booking.quantity} × ${booking.ticketTierName ?? 'Ticket'}`);
    const amount = element('strong', '', formatMoney(booking.amount));
    line.append(eventTier, amount);
    summary.append(line);
  });
  const total = element('p', 'summary-total');
  total.append(element('span', '', 'Total to pay'), element('strong', '', formatMoney(group.total)));
  summary.append(total);
  return summary;
}

function countdownText(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutesText = String(Math.floor(seconds / 60)).padStart(2, '0');
  const secondsText = String(seconds % 60).padStart(2, '0');
  return `${minutesText}:${secondsText}`;
}

async function expireHold(group, countdown) {
  if (countdown.dataset.expiring === 'true') return;
  countdown.dataset.expiring = 'true';
  countdown.textContent = 'Expired. Returning to the event…';
  countdown.classList.add('expired');
  const heldBookings = group.bookings.filter((booking) => booking.status === 'held');
  const results = await Promise.allSettled(heldBookings.map((booking) => cancelBooking(booking.id)));
  if (results.some((result) => result.status === 'rejected')) {
    countdown.textContent = 'Expired. Some seats could not be released; returning to the event…';
  }
  expiryRedirect = window.setTimeout(() => {
    sessionStorage.removeItem(holdStorageKey);
    navigate(`event/${encodeURIComponent(group.eventId)}`);
  }, 2200);
}

function startCountdown(group, countdown) {
  const update = () => {
    const remaining = Date.parse(group.expiresAt) - Date.now();
    if (remaining <= 0) {
      if (activeTimer !== null) window.clearInterval(activeTimer);
      activeTimer = null;
      void expireHold(group, countdown);
      return;
    }
    countdown.textContent = countdownText(remaining);
  };
  update();
  if (countdown.dataset.expiring !== 'true') {
    activeTimer = window.setInterval(update, 1000);
  }
}

function makePaymentField({ id, labelText, type, name, autocomplete, hintText, inputMode, maxLength }) {
  const wrapper = element('div', 'payment-field');
  const input = document.createElement('input');
  input.id = id;
  input.name = name;
  input.type = type;
  input.autocomplete = autocomplete;
  input.required = true;
  if (inputMode) input.inputMode = inputMode;
  if (maxLength) input.maxLength = maxLength;
  input.setAttribute('aria-describedby', `${id}-hint ${id}-error`);
  input.setAttribute('aria-invalid', 'false');
  const label = element('label', 'stacked-label');
  label.htmlFor = id;
  label.append(element('span', 'field-label', labelText), input);
  const hint = element('span', 'field-hint', hintText);
  hint.id = `${id}-hint`;
  const error = element('span', 'field-error');
  error.id = `${id}-error`;
  error.setAttribute('aria-live', 'polite');
  wrapper.append(label, hint, error);
  return { wrapper, input, error };
}

function renderCheckout(shouldFocus = true) {
  const group = loadHoldGroup();
  if (!group) {
    renderMessage('No active ticket hold', 'Choose tickets for an event to start checkout.', '#/events');
    return;
  }

  const section = element('section', 'checkout-section');
  section.append(makeLink('← Back to event', `#/event/${encodeURIComponent(group.eventId)}`, 'back-link'));
  const heading = element('div', 'section-heading');
  heading.append(
    element('div', '', ''),
    element('p', 'section-intro', 'Your seats are held while you complete checkout.'),
  );
  heading.firstElementChild.append(
    element('p', 'eyebrow', 'Almost there'),
    element('h1', '', 'Complete your booking.'),
  );

  const timerPanel = element('section', 'timer-panel');
  timerPanel.setAttribute('aria-labelledby', 'timer-label');
  const timerText = element('p', '', 'Time left to complete payment');
  timerText.id = 'timer-label';
  const countdown = element('p', 'countdown', '');
  countdown.id = 'hold-countdown';
  countdown.setAttribute('role', 'timer');
  countdown.setAttribute('aria-live', 'off');
  timerPanel.append(timerText, countdown);

  const layout = element('div', 'checkout-layout');
  layout.append(renderSummary(group));

  const form = element('form', 'payment-form');
  form.noValidate = true;
  form.setAttribute('aria-labelledby', 'payment-title');
  form.append(element('h2', '', 'Mock Nigerian card payment'));
  form.lastElementChild.id = 'payment-title';
  const cardNumber = makePaymentField({
    id: 'card-number',
    labelText: 'Card number',
    type: 'text',
    name: 'cardNumber',
    autocomplete: 'cc-number',
    inputMode: 'numeric',
    maxLength: 23,
    hintText: 'NGN mock payment: use 4242 4242 4242 4242 for success.',
  });
  cardNumber.input.placeholder = '4242 4242 4242 4242';
  cardNumber.input.pattern = '[0-9 ]{16,23}';
  const cardholder = makePaymentField({
    id: 'cardholder-name',
    labelText: 'Name on card',
    type: 'text',
    name: 'cardholder',
    autocomplete: 'cc-name',
    maxLength: 80,
    hintText: 'Enter the name printed on the card.',
  });
  const expiry = makePaymentField({
    id: 'card-expiry',
    labelText: 'Expiry date',
    type: 'text',
    name: 'expiry',
    autocomplete: 'cc-exp',
    inputMode: 'numeric',
    maxLength: 5,
    hintText: 'Enter the month and year as MM/YY.',
  });
  expiry.input.placeholder = 'MM/YY';
  expiry.input.pattern = '(0[1-9]|1[0-2])/[0-9]{2}';
  const cvc = makePaymentField({
    id: 'card-cvc',
    labelText: 'Security code',
    type: 'text',
    name: 'cvc',
    autocomplete: 'cc-csc',
    inputMode: 'numeric',
    maxLength: 4,
    hintText: 'Enter 3 or 4 digits.',
  });
  cvc.input.pattern = '[0-9]{3,4}';
  const cardRow = element('div', 'card-fields-row');
  cardRow.append(expiry.wrapper, cvc.wrapper);
  const formError = element('p', 'booking-message error');
  formError.id = 'payment-error';
  formError.setAttribute('role', 'alert');
  const submit = element('button', 'filter-button pay-button', `Pay ${formatMoney(group.total)}`);
  submit.type = 'submit';
  const cancel = makeButton('Cancel hold and return', 'secondary-button', async () => {
    cancel.disabled = true;
    cancel.textContent = 'Cancelling hold…';
    const results = await Promise.allSettled(
      group.bookings.filter((booking) => booking.status === 'held')
        .map((booking) => cancelBooking(booking.id)),
    );
    if (results.some((result) => result.status === 'rejected')) {
      formError.textContent = 'The hold could not be completely cancelled. Please try again or return after the timer expires.';
      cancel.disabled = false;
      cancel.textContent = 'Cancel hold and return';
      return;
    }
    sessionStorage.removeItem(holdStorageKey);
    navigate(`event/${encodeURIComponent(group.eventId)}`);
  });

  form.append(cardNumber.wrapper, cardholder.wrapper, cardRow, formError, submit, cancel);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    formError.textContent = '';
    const cardValue = cardNumber.input.value.replace(/\s/g, '');
    const nameValue = cardholder.input.value.trim();
    const expiryValue = expiry.input.value.trim();
    const cvcValue = cvc.input.value.trim();
    const validCard = /^\d{16}$/.test(cardValue);
    const validName = nameValue.length > 0;
    const validCvc = /^\d{3,4}$/.test(cvcValue);
    const expiryMatch = expiryValue.match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
    const expiryYear = expiryMatch ? 2000 + Number(expiryMatch[2]) : 0;
    const expiryMonth = expiryMatch ? Number(expiryMatch[1]) : 0;
    const now = new Date();
    const validExpiry = Boolean(expiryMatch)
      && (expiryYear > now.getFullYear()
        || (expiryYear === now.getFullYear() && expiryMonth >= now.getMonth() + 1));
    setFieldError(cardNumber.input, cardNumber.error, validCard ? '' : 'Enter a valid 16-digit card number.');
    setFieldError(cardholder.input, cardholder.error, validName ? '' : 'Enter the name on the card.');
    setFieldError(expiry.input, expiry.error, validExpiry ? '' : 'Choose a current or future expiry month.');
    setFieldError(cvc.input, cvc.error, validCvc ? '' : 'Enter a 3 or 4 digit security code.');
    if (!validCard || !validName || !validExpiry || !validCvc) {
      form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }

    submit.disabled = true;
    submit.textContent = 'Processing payment…';
    try {
      for (let index = 0; index < group.bookings.length; index += 1) {
        const booking = group.bookings[index];
        if (booking.status !== 'held') continue;
        const result = await payBooking(booking.id, { card: cardValue, amount: booking.amount });
        group.bookings[index] = { ...result.booking, ticketTierName: booking.ticketTierName };
        storeHoldGroup(group);
      }
      group.paidAt = new Date().toISOString();
      storeHoldGroup(group);
      navigate('confirmation');
    } catch (error) {
      storeHoldGroup(group);
      formError.textContent = error.message ?? 'Payment could not be completed. Check your card details and try again.';
      submit.disabled = false;
      submit.textContent = `Pay ${formatMoney(group.bookings
        .filter((booking) => booking.status === 'held')
        .reduce((sum, booking) => sum + booking.amount, 0))}`;
    }
  });

  layout.append(form);
  section.append(heading, timerPanel, layout);
  app.replaceChildren(section);
  startCountdown(group, countdown);
  if (shouldFocus) focusHeading();
}

function renderConfirmation(shouldFocus = true) {
  const group = loadHoldGroup();
  if (!group || group.bookings.some((booking) => booking.status !== 'paid')) {
    renderMessage('No completed booking', 'Complete a payment to see your booking confirmation.', '#/events');
    return;
  }
  const section = element('section', 'confirmation-page');
  const card = element('article', 'confirmation-card');
  card.append(
    element('p', 'eyebrow', 'You are on the list'),
    element('h1', '', 'It’s a date.'),
    element('p', '', `Thanks, ${group.attendeeName}. Your booking is confirmed.`),
    element('h2', 'summary-event-title', group.eventTitle),
    element('p', 'event-date', `${formatEventDate(group.eventDate)} · ${group.venue}`),
  );
  group.bookings.forEach((booking) => {
    card.append(element('p', 'summary-line', `${booking.quantity} × ${booking.ticketTierName ?? 'Ticket'} — ${formatMoney(booking.amount)}`));
  });
  card.append(
    element('p', 'summary-total', `Total paid: ${formatMoney(group.total)}`),
    makeLink('Explore more events', '#/events', 'filter-button'),
  );
  section.append(card);
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

function makeLabeledInput(id, labelText, type = 'text', autocomplete = '') {
  const label = element('label', 'stacked-label');
  const input = document.createElement('input');
  input.id = id;
  input.name = id;
  input.type = type;
  input.required = true;
  if (autocomplete) input.autocomplete = autocomplete;
  input.setAttribute('aria-describedby', `${id}-error`);
  input.setAttribute('aria-invalid', 'false');
  const error = element('span', 'field-error');
  error.id = `${id}-error`;
  error.setAttribute('aria-live', 'polite');
  label.htmlFor = id;
  label.append(element('span', 'field-label', labelText), input);
  return { label, input, error };
}

function renderLogin(shouldFocus = true) {
  const section = element('section', 'account-section');
  section.append(
    element('p', 'eyebrow', 'Welcome back'),
    element('h1', '', 'Sign in to Gather.'),
    element('p', 'section-intro', 'Use your attendee, organizer or staff account.'),
  );
  const form = element('form', 'account-form');
  const email = makeLabeledInput('login-email', 'Email address', 'email', 'username');
  const password = makeLabeledInput('login-password', 'Password', 'password', 'current-password');
  const error = element('p', 'booking-message error');
  error.setAttribute('role', 'alert');
  const submit = element('button', 'filter-button', 'Sign in');
  submit.type = 'submit';
  form.append(email.label, email.error, password.label, password.error, error, submit);
  const createAccountLink = makeLink('Create an account', '#/signup', 'text-link');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Signing in…';
    try {
      await login({ email: email.input.value.trim(), password: password.input.value });
      updateNavigation();
      navigate('events');
    } catch (loginError) {
      error.textContent = loginError.message ?? 'Sign in failed.';
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  });
  section.append(form, createAccountLink);
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

function renderSignup(shouldFocus = true) {
  const section = element('section', 'account-section');
  section.append(
    element('p', 'eyebrow', 'Join Gather'),
    element('h1', '', 'Create an account.'),
    element('p', 'section-intro', 'Create an attendee account to book tickets.'),
  );
  const form = element('form', 'account-form');
  const email = makeLabeledInput('signup-email', 'Email address', 'email', 'username');
  const password = makeLabeledInput('signup-password', 'Password', 'password', 'new-password');
  password.input.minLength = 12;
  const error = element('p', 'booking-message error');
  error.setAttribute('role', 'alert');
  const submit = element('button', 'filter-button', 'Create account');
  submit.type = 'submit';
  form.append(email.label, email.error, password.label, password.error, error, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Creating account…';
    try {
      await signup({
        email: email.input.value.trim(),
        password: password.input.value,
      });
      updateNavigation();
      navigate('events');
    } catch (signupError) {
      error.textContent = signupError.message ?? 'Account creation failed.';
      submit.disabled = false;
      submit.textContent = 'Create account';
    }
  });
  section.append(form, makeLink('Back to sign in', '#/login', 'text-link'));
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

async function renderTickets(shouldFocus = true, version = routeVersion) {
  const user = getCurrentUser();
  if (user?.role !== 'attendee') {
    if (!user) navigate('login');
    else renderMessage('Attendee access only', 'Sign in with an attendee account to view tickets.', '#/events');
    return;
  }
  showLoading('Loading your tickets…');
  const tickets = await getMyTickets();
  if (version !== routeVersion) return;
  const section = element('section', 'account-section');
  section.append(
    element('p', 'eyebrow', 'Your plans'),
    element('h1', '', 'My tickets.'),
  );
  if (tickets.length === 0) {
    section.append(element('p', 'empty-state', 'You have no tickets yet.'));
  }
  tickets.forEach((ticket) => {
    const card = element('article', 'ticket-card');
    const status = element('p', '', `Status: ${ticket.status.replaceAll('_', ' ')}`);
    card.append(
      element('h2', '', ticket.eventTitle),
      element('p', '', `${ticket.quantity} × ${ticket.ticketTierName}`),
      element('p', 'event-date', `Booking ${ticket.bookingId}`),
      status,
      element('p', '', `Check-in: ${ticket.checkInStatus.replaceAll('_', ' ')}`),
      element('p', 'summary-total', formatMoney(ticket.amount)),
    );
    if (ticket.qrPayload) {
      const qrLabel = element('p', 'field-hint', 'Signed ticket payload');
      const qrPayload = element('code', 'qr-payload', ticket.qrPayload);
      qrPayload.style.wordBreak = 'break-all';
      card.append(qrLabel, qrPayload);
    }
    if (ticket.status === 'waitlist_offered') {
      card.append(element(
        'p',
        'booking-message',
        `Your offer expires at ${new Date(ticket.expiresAt).toLocaleTimeString()}.`,
      ));
      const accept = makeButton('Accept offer', 'filter-button', async () => {
        accept.disabled = true;
        accept.textContent = 'Accepting…';
        try {
          const booking = await acceptWaitlistOffer(ticket.bookingId);
          const holdGroup = {
            eventId: ticket.eventId,
            eventTitle: ticket.eventTitle,
            eventDate: ticket.eventDate,
            venue: ticket.venue,
            attendeeName: user.email,
            bookings: [{ ...booking, ticketTierName: ticket.ticketTierName }],
            expiresAt: booking.expiresAt,
            total: booking.amount,
          };
          sessionStorage.setItem(holdStorageKey, JSON.stringify(holdGroup));
          navigate('checkout');
        } catch (error) {
          card.append(element('p', 'booking-message error', error.message));
          accept.disabled = false;
          accept.textContent = 'Accept offer';
        }
      });
      const decline = makeButton('Decline offer', 'secondary-button', async () => {
        decline.disabled = true;
        try {
          await declineWaitlistOffer(ticket.bookingId);
          await renderTickets(false);
        } catch (error) {
          card.append(element('p', 'booking-message error', error.message));
          decline.disabled = false;
        }
      });
      card.append(accept, decline);
    }
    if (ticket.status === 'held' || ticket.status === 'paid') {
      const cancel = makeButton('Cancel booking', 'secondary-button', async () => {
        cancel.disabled = true;
        cancel.textContent = 'Cancelling…';
        try {
          const cancellation = await cancelBooking(ticket.bookingId);
          status.textContent = 'Status: cancelled';
          cancel.textContent = 'Cancelled';
          card.append(element(
            'p',
            'booking-message',
            cancellation.refund
              ? `Refund amount: ${formatMoney(cancellation.refund.amount)}`
              : 'No payment was collected; the ticket hold was released.',
          ));
        } catch (error) {
          cancel.disabled = false;
          cancel.textContent = 'Cancel booking';
          card.append(element('p', 'booking-message error', error.message));
        }
      });
      card.append(cancel);
    }
    section.append(card);
  });
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

async function renderOrganizerDashboard(shouldFocus = true, version = routeVersion) {
  const user = getCurrentUser();
  if (user?.role !== 'organizer') {
    if (!user) navigate('login');
    else renderMessage('Organizer access only', 'Sign in with an organizer account to manage events.', '#/events');
    return;
  }
  showLoading('Loading your events…');
  const events = await getOrganizerEvents();
  if (version !== routeVersion) return;
  const section = element('section', 'account-section');
  section.append(
    element('p', 'eyebrow', 'Organizer tools'),
    element('h1', '', 'Your events.'),
  );
  const form = element('form', 'account-form');
  const title = makeLabeledInput('new-event-title', 'Event title');
  const venue = makeLabeledInput('new-event-venue', 'Venue');
  const city = makeLabeledInput('new-event-city', 'City');
  const start = makeLabeledInput('new-event-start', 'Event start', 'datetime-local');
  start.input.required = true;
  const initialTierName = makeLabeledInput('new-event-tier', 'First ticket tier');
  initialTierName.input.value = 'General admission';
  const initialTierPrice = makeLabeledInput('new-event-price', 'Ticket price in pence', 'number');
  initialTierPrice.input.min = '0';
  initialTierPrice.input.step = '1';
  initialTierPrice.input.value = '2500';
  const initialTierQuantity = makeLabeledInput('new-event-quantity', 'Ticket quantity', 'number');
  initialTierQuantity.input.min = '1';
  initialTierQuantity.input.step = '1';
  initialTierQuantity.input.value = '50';
  const formError = element('p', 'booking-message error');
  formError.setAttribute('role', 'alert');
  const submit = element('button', 'filter-button', 'Create event');
  submit.type = 'submit';
  for (const field of [
    title, venue, city, start, initialTierName, initialTierPrice, initialTierQuantity,
  ]) {
    form.append(field.label, field.error);
  }
  form.append(formError, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = 'Creating…';
    formError.textContent = '';
    try {
      const created = await createEvent({
        title: title.input.value.trim(),
        venue: venue.input.value.trim(),
        city: city.input.value.trim(),
        startAt: new Date(start.input.value).toISOString(),
      });
      await createTicketTier(created.id, {
        name: initialTierName.input.value.trim(),
        price: Number(initialTierPrice.input.value),
        quantity: Number(initialTierQuantity.input.value),
      });
      await renderOrganizerDashboard(false);
    } catch (error) {
      formError.textContent = error.message;
      submit.disabled = false;
      submit.textContent = 'Create event';
    }
  });
  section.append(form);
  const heading = element('h2', '', 'Events you own');
  section.append(heading);
  if (events.length === 0) section.append(element('p', 'empty-state', 'No events yet.'));
  events.forEach((event) => {
    const card = element('article', 'ticket-card');
    const bookingsArea = element('div');
    card.append(
      element('h3', '', event.title),
      element('p', '', `${event.date} · ${event.venue}, ${event.city}`),
      element('p', 'field-hint', `Event ID: ${event.id}`),
      element('p', '', `Status: ${event.status}`),
    );
    const viewBookings = makeButton('View bookings', 'secondary-button', async () => {
      viewBookings.disabled = true;
      viewBookings.textContent = 'Loading bookings…';
      bookingsArea.replaceChildren();
      try {
        const bookings = await getEventBookings(event.id);
        bookingsArea.replaceChildren(
          ...(bookings.length
            ? bookings.map((booking) => element(
              'p',
              'field-hint',
              `${booking.quantity} ticket(s) · ${booking.status} · ${formatMoney(booking.amount)}`,
            ))
            : [element('p', 'field-hint', 'No bookings for this event yet.')]),
        );
      } catch (error) {
        bookingsArea.append(element('p', 'booking-message error', error.message));
      } finally {
        viewBookings.disabled = false;
        viewBookings.textContent = 'View bookings';
      }
    });
    card.append(viewBookings, bookingsArea);
    const staffForm = element('form', 'staff-assignment-form');
    const staffId = makeLabeledInput(`staff-id-${event.id}`, 'Staff account ID');
    const assignmentMessage = element('p', 'booking-message');
    assignmentMessage.setAttribute('role', 'status');
    const assign = element('button', 'secondary-button', 'Assign staff');
    assign.type = 'submit';
    const removeAssignment = makeButton('Remove assignment', 'secondary-button', async () => {
      removeAssignment.disabled = true;
      try {
        await unassignStaff(event.id, staffId.input.value.trim());
        assignmentMessage.textContent = 'Staff assignment removed.';
        assignmentMessage.className = 'booking-message success';
      } catch (error) {
        assignmentMessage.textContent = error.message;
        assignmentMessage.className = 'booking-message error';
      } finally {
        removeAssignment.disabled = false;
      }
    });
    staffForm.append(staffId.label, staffId.error, assignmentMessage, assign, removeAssignment);
    staffForm.addEventListener('submit', async (submitEvent) => {
      submitEvent.preventDefault();
      assign.disabled = true;
      try {
        await assignStaff(event.id, staffId.input.value.trim());
        assignmentMessage.textContent = 'Staff assigned to this event.';
        assignmentMessage.className = 'booking-message success';
      } catch (error) {
        assignmentMessage.textContent = error.message;
        assignmentMessage.className = 'booking-message error';
      } finally {
        assign.disabled = false;
      }
    });
    card.append(staffForm);
    if (event.status === 'draft') {
      const publish = makeButton('Publish event', 'secondary-button', async () => {
        publish.disabled = true;
        publish.textContent = 'Publishing…';
        try {
          await publishEvent(event.id);
          await renderOrganizerDashboard(false);
        } catch (error) {
          publish.disabled = false;
          publish.textContent = 'Publish event';
          card.append(element('p', 'booking-message error', error.message));
        }
      });
      card.append(publish);
    }

    const edit = makeButton('Edit event', 'secondary-button', () => {
      if (card.querySelector('.event-edit-form')) return;
      const editForm = element('form', 'account-form event-edit-form');
      const fields = [
        makeLabeledInput(`edit-title-${event.id}`, 'Event title'),
        makeLabeledInput(`edit-venue-${event.id}`, 'Venue'),
        makeLabeledInput(`edit-city-${event.id}`, 'City'),
        makeLabeledInput(`edit-date-${event.id}`, 'Date', 'date'),
      ];
      [event.title, event.venue, event.city, event.date].forEach((value, index) => {
        fields[index].input.value = value;
        editForm.append(fields[index].label, fields[index].error);
      });
      const editError = element('p', 'booking-message error');
      editError.setAttribute('role', 'alert');
      const save = element('button', 'filter-button', 'Save changes');
      save.type = 'submit';
      editForm.append(editError, save);
      editForm.addEventListener('submit', async (submitEvent) => {
        submitEvent.preventDefault();
        save.disabled = true;
        save.textContent = 'Saving…';
        try {
          await updateEvent(event.id, {
            title: fields[0].input.value.trim(),
            venue: fields[1].input.value.trim(),
            city: fields[2].input.value.trim(),
            date: fields[3].input.value,
          });
          await renderOrganizerDashboard(false);
        } catch (error) {
          editError.textContent = error.message;
          save.disabled = false;
          save.textContent = 'Save changes';
        }
      });
      card.append(editForm);
    });
    card.append(edit);

    const tierForm = element('form', 'account-form tier-create-form');
    const tierName = makeLabeledInput(`tier-name-${event.id}`, 'Ticket tier name');
    const tierPrice = makeLabeledInput(`tier-price-${event.id}`, 'Price in pence', 'number');
    tierPrice.input.min = '0';
    tierPrice.input.step = '1';
    const tierQuantity = makeLabeledInput(`tier-quantity-${event.id}`, 'Ticket quantity', 'number');
    tierQuantity.input.min = '1';
    tierQuantity.input.step = '1';
    const tierError = element('p', 'booking-message error');
    tierError.setAttribute('role', 'alert');
    const addTier = element('button', 'secondary-button', 'Add ticket tier');
    addTier.type = 'submit';
    tierForm.append(
      tierName.label, tierName.error,
      tierPrice.label, tierPrice.error,
      tierQuantity.label, tierQuantity.error,
      tierError, addTier,
    );
    tierForm.addEventListener('submit', async (submitEvent) => {
      submitEvent.preventDefault();
      addTier.disabled = true;
      addTier.textContent = 'Adding tier…';
      try {
        await createTicketTier(event.id, {
          name: tierName.input.value.trim(),
          price: Number(tierPrice.input.value),
          quantity: Number(tierQuantity.input.value),
        });
        await renderOrganizerDashboard(false);
      } catch (error) {
        tierError.textContent = error.message;
        addTier.disabled = false;
        addTier.textContent = 'Add ticket tier';
      }
    });
    card.append(tierForm);
    section.append(card);
  });
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

function renderStaffScanner(shouldFocus = true) {
  const user = getCurrentUser();
  if (user?.role !== 'staff') {
    if (!user) navigate('login');
    else renderMessage('Staff access only', 'Sign in with a staff account to scan tickets.', '#/events');
    return;
  }
  const section = element('section', 'account-section');
  section.append(
    element('p', 'eyebrow', 'Entry desk'),
    element('h1', '', 'Scan a ticket.'),
    element('p', 'section-intro', 'Enter the event ID and signed ticket payload. Only assigned events can be checked in.'),
    element('p', 'field-hint', `Share this staff account ID with the event organizer: ${user.id}`),
  );
  const form = element('form', 'account-form');
  const eventId = makeLabeledInput('scan-event-id', 'Event ID');
  const qrPayload = makeLabeledInput('scan-qr-payload', 'Signed ticket payload');
  const message = element('p', 'booking-message');
  message.setAttribute('role', 'status');
  const submit = element('button', 'filter-button', 'Check in ticket');
  submit.type = 'submit';
  form.append(eventId.label, eventId.error, qrPayload.label, qrPayload.error, message, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.textContent = '';
    message.className = 'booking-message';
    submit.disabled = true;
    submit.textContent = 'Checking ticket…';
    try {
      const booking = await scanTicket(eventId.input.value.trim(), qrPayload.input.value.trim());
      message.textContent = `Ticket checked in. Booking status: ${booking.status}.`;
      message.classList.add('success');
    } catch (error) {
      message.textContent = error.message;
      message.classList.add('error');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Check in ticket';
    }
  });
  section.append(form);
  app.replaceChildren(section);
  if (shouldFocus) focusHeading();
}

async function renderRoute() {
  clearTimer();
  const version = ++routeVersion;
  const shouldFocus = hasRenderedRoute;
  hasRenderedRoute = true;
  updateNavigation();
  const [route, id] = routeParts();
  if (route === 'logout') {
    await logout();
    updateNavigation();
    navigate('events');
    return;
  }
  try {
    if (route === 'event' && id) {
      await renderDetail(id, shouldFocus, version);
    } else if (route === 'checkout') {
      renderCheckout(shouldFocus);
    } else if (route === 'confirmation') {
      renderConfirmation(shouldFocus);
    } else if (route === 'login') {
      renderLogin(shouldFocus);
    } else if (route === 'signup') {
      renderSignup(shouldFocus);
    } else if (route === 'tickets') {
      await renderTickets(shouldFocus, version);
    } else if (route === 'organizer') {
      await renderOrganizerDashboard(shouldFocus, version);
    } else if (route === 'scan') {
      renderStaffScanner(shouldFocus);
    } else {
      await renderList(shouldFocus, version);
    }
  } catch (error) {
    if (version === routeVersion) showError(error, `#/${route || 'events'}`);
  }
}

window.addEventListener('hashchange', () => {
  if (window.location.hash === '#main-content') return;
  void renderRoute();
});

if (!window.location.hash) navigate('events');
else void renderRoute();
