import './style.css';

const app = document.querySelector('#app');
const customerStorageKey = 'fieldhouse-customer-id';
let customerId = localStorage.getItem(customerStorageKey) || 'guest-01';
let items = [];
let bookings = [];
let activeFilter = 'all';
let searchTerm = '';
let notice = null;
let loading = true;

const categoryMarks = {
  Photography: 'PH',
  Audio: 'AU',
  Presentation: 'AV',
  Lighting: 'LX',
};

const descriptions = {
  'camera-kit': '4K body, prime lens, batteries',
  'field-audio': '32-bit recorder with stereo microphones',
  projector: 'Short-throw projector, HDMI ready',
  'lighting-kit': 'Two LED panels with stands',
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'content-type': 'application/json', ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || 'The request could not be completed.');
  }
  return result;
}

async function loadData() {
  loading = true;
  render();
  try {
    const [itemResult, bookingResult] = await Promise.all([
      request(`/api/items?personId=${encodeURIComponent(customerId)}`),
      request(`/api/bookings?personId=${encodeURIComponent(customerId)}`),
    ]);
    items = itemResult.items;
    bookings = bookingResult.bookings;
  } catch (error) {
    notice = { type: 'error', text: error.message };
  } finally {
    loading = false;
    render();
  }
}

function getVisibleItems() {
  return items.filter((item) => {
    const matchesSearch = `${item.name} ${item.category} ${item.id}`
      .toLowerCase()
      .includes(searchTerm.toLowerCase());
    const matchesFilter = activeFilter === 'all'
      || (activeFilter === 'available' && item.stock > 0)
      || (activeFilter === 'waitlist' && item.isWaitlisted);
    return matchesSearch && matchesFilter;
  });
}

function renderItems() {
  const grid = document.querySelector('#inventory-grid');
  if (!grid) return;

  if (loading) {
    grid.innerHTML = '<p class="empty-state">Loading inventory...</p>';
    return;
  }

  const visibleItems = getVisibleItems();
  const shownCount = document.querySelector('#shown-count');
  if (shownCount) shownCount.textContent = String(visibleItems.length).padStart(2, '0');
  if (visibleItems.length === 0) {
    grid.innerHTML = '<p class="empty-state">No equipment matches this view.</p>';
    return;
  }

  grid.innerHTML = visibleItems.map((item, index) => {
    const available = item.stock > 0;
    const stockLabel = available
      ? `${item.stock} available`
      : `${item.waitlistCount} waiting`;
    const action = available
      ? `<button class="button button-dark" data-action="book" data-item="${escapeHtml(item.id)}">Reserve item <span aria-hidden="true">&rarr;</span></button>`
      : item.isWaitlisted
        ? `<button class="button button-muted" data-action="leave" data-item="${escapeHtml(item.id)}">Leave waitlist</button>`
        : `<button class="button button-outline" data-action="join" data-item="${escapeHtml(item.id)}">Join waitlist <span aria-hidden="true">&rarr;</span></button>`;

    return `
      <article class="item-row" style="--row-index: ${index}">
        <div class="item-mark mark-${escapeHtml((item.category || 'General').toLowerCase())}" aria-hidden="true">
          <span>${escapeHtml(categoryMarks[item.category] || 'EQ')}</span>
        </div>
        <div class="item-copy">
          <div class="item-heading">
            <h3>${escapeHtml(item.name)}</h3>
            <span class="category-label">${escapeHtml(item.category)}</span>
          </div>
          <p>${escapeHtml(descriptions[item.id] || 'Equipment available for reservation')}</p>
          <span class="item-id">ID / ${escapeHtml(item.id)}</span>
        </div>
        <div class="item-action">
          <span class="stock-label ${available ? 'in-stock' : 'out-stock'}">
            <span class="stock-dot" aria-hidden="true"></span>${stockLabel}
          </span>
          ${action}
        </div>
      </article>`;
  }).join('');
}

function renderBookings() {
  const list = document.querySelector('#booking-list');
  if (!list) return;

  const activeBookings = bookings.filter((booking) => booking.status === 'active');
  document.querySelector('#booking-count').textContent = String(activeBookings.length).padStart(2, '0');
  if (activeBookings.length === 0) {
    list.innerHTML = '<p class="empty-bookings">Your reservations will appear here.</p>';
    return;
  }

  list.innerHTML = activeBookings.map((booking) => {
    const item = items.find((entry) => entry.id === booking.itemId);
    return `
      <article class="booking-row">
        <div>
          <h3>${escapeHtml(item?.name || booking.itemId)}</h3>
          <span class="booking-code">${escapeHtml(booking.id)}</span>
        </div>
        <button class="cancel-button" data-action="cancel" data-booking="${escapeHtml(booking.id)}" aria-label="Cancel ${escapeHtml(item?.name || 'reservation')}">Cancel</button>
      </article>`;
  }).join('');
}

function render() {
  const availableCount = items.filter((item) => item.stock > 0).length;
  const waitingCount = items.reduce((total, item) => total + item.waitlistCount, 0);

  app.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <a class="brand" href="#" aria-label="Fieldhouse equipment desk home">
          <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="brand-name">FIELDHOUSE<span> / EQUIPMENT DESK</span></span>
        </a>
        <div class="topbar-right">
          <span class="service-status"><span></span> SERVICE ONLINE</span>
          <form id="person-form" class="person-form">
            <label for="person-id">CUSTOMER ID</label>
            <input id="person-id" name="personId" value="${escapeHtml(customerId)}" maxlength="60" required aria-label="Customer ID">
            <button type="submit" title="Use this customer ID" aria-label="Update customer ID">&#8629;</button>
          </form>
        </div>
      </header>

      <main>
        <section class="intro-band">
          <div class="intro-copy">
            <p class="eyebrow"><span>RESOURCE LIBRARY</span><span class="eyebrow-line"></span><span>01 — 04</span></p>
            <h1>Make room for<br><em>good work.</em></h1>
            <p class="intro-description">Reserve the gear your next project needs. Pick up from the equipment desk when you're ready.</p>
          </div>
          <div class="summary-block" aria-label="Inventory summary">
            <div class="summary-item"><strong>${String(items.length).padStart(2, '0')}</strong><span>ITEM TYPES</span></div>
            <div class="summary-item"><strong>${String(availableCount).padStart(2, '0')}</strong><span>AVAILABLE</span></div>
            <div class="summary-item"><strong>${String(waitingCount).padStart(2, '0')}</strong><span>WAITLISTED</span></div>
          </div>
          <div class="intro-stamp" aria-hidden="true"><span>CHECK<br>IT OUT</span><b>FH</b></div>
        </section>

        ${notice ? `<div class="notice notice-${notice.type}" role="status">${escapeHtml(notice.text)}<button data-action="dismiss" aria-label="Dismiss message">&times;</button></div>` : ''}

        <div class="workspace">
          <section class="inventory-section" aria-labelledby="inventory-title">
            <div class="section-heading">
              <div><p class="section-kicker">THE COLLECTION</p><h2 id="inventory-title">Equipment <span>(${String(items.length).padStart(2, '0')})</span></h2></div>
              <label class="search-box"><span aria-hidden="true">&#9906;</span><input id="inventory-search" type="search" placeholder="Find equipment" value="${escapeHtml(searchTerm)}" aria-label="Search equipment"></label>
            </div>
            <div class="filter-bar" role="group" aria-label="Filter equipment">
              <button class="filter-button ${activeFilter === 'all' ? 'is-active' : ''}" data-filter="all">All items</button>
              <button class="filter-button ${activeFilter === 'available' ? 'is-active' : ''}" data-filter="available">Available</button>
              <button class="filter-button ${activeFilter === 'waitlist' ? 'is-active' : ''}" data-filter="waitlist">My waitlists</button>
            </div>
            <div id="inventory-grid" class="inventory-grid"></div>
            <div class="collection-foot"><span>UPDATED JUST NOW</span><span>SHOWING <b id="shown-count">00</b> OF ${String(items.length).padStart(2, '0')}</span></div>
          </section>

          <aside class="booking-section" aria-labelledby="booking-title">
            <div class="booking-heading">
              <p class="section-kicker">YOUR ACCOUNT</p>
              <h2 id="booking-title">On loan <span id="booking-count">00</span></h2>
            </div>
            <div id="booking-list" class="booking-list"></div>
            <div class="booking-note"><span class="note-mark" aria-hidden="true">i</span><p>Cancelling a reservation releases the item to the next person waiting.</p></div>
          </aside>
        </div>
      </main>

      <footer class="page-footer"><span>FIELDHOUSE RESOURCE LIBRARY</span><span>TAKE CARE. MAKE THINGS.</span></footer>
    </div>`;

  renderItems();
  renderBookings();
}

async function handleAction(button) {
  const { action, item, booking } = button.dataset;
  if (action === 'dismiss') {
    notice = null;
    render();
    return;
  }

  button.disabled = true;
  try {
    if (action === 'book') {
      const result = await request(`/api/items/${encodeURIComponent(item)}/book`, {
        method: 'POST',
        body: JSON.stringify({ personId: customerId }),
      });
      notice = { type: 'success', text: `Reserved. Your booking ID is ${result.booking.id}.` };
    } else if (action === 'join') {
      const result = await request(`/api/items/${encodeURIComponent(item)}/waitlist`, {
        method: 'POST',
        body: JSON.stringify({ personId: customerId }),
      });
      notice = { type: 'success', text: result.joined ? 'You joined the waitlist.' : 'You are already on this waitlist.' };
    } else if (action === 'leave') {
      await request(`/api/items/${encodeURIComponent(item)}/waitlist?personId=${encodeURIComponent(customerId)}`, {
        method: 'DELETE',
      });
      notice = { type: 'success', text: 'You left the waitlist.' };
    } else if (action === 'cancel') {
      const result = await request(`/api/bookings/${encodeURIComponent(booking)}/cancel`, { method: 'POST' });
      notice = {
        type: 'success',
        text: result.booking.promotedBooking ? 'Cancelled. The next person on the waitlist was promoted.' : 'Reservation cancelled.',
      };
    }
    await loadData();
  } catch (error) {
    notice = { type: 'error', text: error.message };
    render();
  }
}

app.addEventListener('click', (event) => {
  const filterButton = event.target.closest('[data-filter]');
  if (filterButton) {
    activeFilter = filterButton.dataset.filter;
    render();
    return;
  }

  const actionButton = event.target.closest('[data-action]');
  if (actionButton) void handleAction(actionButton);
});

app.addEventListener('input', (event) => {
  if (event.target.id === 'inventory-search') {
    searchTerm = event.target.value;
    renderItems();
  }
});

app.addEventListener('submit', (event) => {
  if (event.target.id !== 'person-form') return;
  event.preventDefault();
  const nextId = new FormData(event.target).get('personId').trim();
  if (!nextId || nextId === customerId) return;
  customerId = nextId;
  localStorage.setItem(customerStorageKey, customerId);
  notice = null;
  void loadData();
});

render();
void loadData();
