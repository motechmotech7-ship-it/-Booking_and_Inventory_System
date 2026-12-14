import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

function ensureDatabaseDirectory(databasePath) {
  if (databasePath === ':memory:') return;
  mkdirSync(dirname(resolve(databasePath)), { recursive: true });
}

export function createSqliteRepositories(databasePath) {
  const path = databasePath === ':memory:' ? ':memory:' : resolve(databasePath);
  ensureDatabaseDirectory(path);

  const database = new DatabaseSync(path);
  database.exec('PRAGMA foreign_keys = ON');

  const schemaPath = fileURLToPath(new URL('./schema.sql', import.meta.url));
  database.exec(readFileSync(schemaPath, 'utf8'));
  const eventColumns = database.prepare('PRAGMA table_info(events)').all();
  if (!eventColumns.some((column) => column.name === 'owner_id')) {
    database.exec('ALTER TABLE events ADD COLUMN owner_id TEXT REFERENCES users(id)');
  }
  if (!eventColumns.some((column) => column.name === 'start_at')) {
    database.exec('ALTER TABLE events ADD COLUMN start_at TEXT');
    database.exec(`
      UPDATE events
      SET start_at = date || 'T00:00:00.000Z'
      WHERE start_at IS NULL
    `);
  }

  function eventRowToValue(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      venue: row.venue,
      city: row.city,
      date: row.date,
      startAt: row.start_at ?? `${row.date}T00:00:00.000Z`,
      price: row.price_cents,
      status: row.status,
      ownerId: row.owner_id ?? null,
    };
  }

  const bookingColumns = database.prepare('PRAGMA table_info(bookings)').all();
  if (!bookingColumns.some((column) => column.name === 'checked_in_at')) {
    database.exec('ALTER TABLE bookings ADD COLUMN checked_in_at TEXT');
  }

  function bookingRowToValue(row) {
    if (!row) return null;
    return {
      id: row.id,
      eventId: row.event_id,
      attendeeId: row.attendee_id,
      ticketTierId: row.ticket_tier_id,
      quantity: row.quantity,
      amount: row.amount_cents,
      status: row.status,
      expiresAt: row.expires_at,
      promotedBooking: row.promoted_booking,
      checkedInAt: row.checked_in_at ?? null,
    };
  }

  function releaseReservedTickets(ticketTierId, quantity) {
    const release = database.prepare(`
      UPDATE ticket_tiers
      SET sold = sold - ?
      WHERE id = ? AND sold >= ?
    `).run(quantity, ticketTierId, quantity);
    if (release.changes !== 1) {
      throw new Error(`Could not release reserved tickets for tier ${ticketTierId}.`);
    }
  }

  function offerNextWaitlisted(ticketTierId, offerExpiresAt) {
    const offers = [];
    while (true) {
      const queued = database.prepare(`
        SELECT entry.id, entry.attendee_id, entry.quantity, tier.event_id,
               tier.price_cents, tier.capacity, tier.sold
        FROM ticket_waitlist_entries AS entry
        JOIN ticket_tiers AS tier ON tier.id = entry.ticket_tier_id
        WHERE entry.ticket_tier_id = ?
        ORDER BY entry.position ASC
        LIMIT 1
      `).get(ticketTierId);
      if (!queued || queued.sold + queued.quantity > queued.capacity) break;

      const amount = queued.price_cents * queued.quantity;
      if (!Number.isSafeInteger(amount)) {
        throw new Error(`Waitlist booking amount is outside the safe integer range for tier ${ticketTierId}.`);
      }

      const reservation = database.prepare(`
        UPDATE ticket_tiers
        SET sold = sold + ?
        WHERE id = ? AND sold + ? <= capacity
      `).run(queued.quantity, ticketTierId, queued.quantity);
      if (reservation.changes !== 1) break;

      const bookingId = randomUUID();
      database.prepare(`
        INSERT INTO bookings (
          id, event_id, attendee_id, ticket_tier_id, quantity,
          amount_cents, status, expires_at, promoted_booking
        ) VALUES (?, ?, ?, ?, ?, ?, 'waitlist_offered', ?, NULL)
      `).run(
        bookingId,
        queued.event_id,
        queued.attendee_id,
        ticketTierId,
        queued.quantity,
        amount,
        offerExpiresAt,
      );
      database.prepare('DELETE FROM ticket_waitlist_entries WHERE id = ?').run(queued.id);
      offers.push({
        id: bookingId,
        eventId: queued.event_id,
        attendeeId: queued.attendee_id,
        ticketTierId,
        quantity: queued.quantity,
        amount,
        status: 'waitlist_offered',
        expiresAt: offerExpiresAt,
        promotedBooking: null,
      });
    }
    return offers;
  }

  const users = {
    async findById(id) {
      const row = database.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id);
      return row ? { id: row.id, email: row.email, role: row.role } : null;
    },
    async findByEmail(email) {
      const row = database.prepare(`
        SELECT id, email, role, password_salt, password_hash
        FROM users
        WHERE email = ?
      `).get(email);
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        role: row.role,
        passwordSalt: row.password_salt,
        passwordHash: row.password_hash,
      };
    },
    async save(user) {
      database.prepare(`
        INSERT INTO users (id, email, role, password_salt, password_hash)
        VALUES (?, ?, ?, ?, ?)
      `).run(user.id, user.email, user.role, user.passwordSalt, user.passwordHash);
      return {
        id: user.id,
        email: user.email,
        role: user.role,
      };
    },
  };

  const events = {
    async findById(id) {
      const row = database.prepare(`
        SELECT id, title, venue, city, date, start_at, price_cents, status, owner_id
        FROM events WHERE id = ?
      `).get(id);
      return eventRowToValue(row);
    },
    async list(predicate = () => true) {
      const rows = database.prepare(`
        SELECT id, title, venue, city, date, start_at, price_cents, status, owner_id
        FROM events WHERE 1 = ?
      `).all(1);
      return rows.map(eventRowToValue).filter(predicate);
    },
    async save(value) {
      database.prepare(`
        INSERT INTO events (id, title, venue, city, date, start_at, price_cents, status, owner_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          venue = excluded.venue,
          city = excluded.city,
          date = excluded.date,
          start_at = excluded.start_at,
          price_cents = excluded.price_cents,
          status = excluded.status,
          owner_id = excluded.owner_id
      `).run(
        value.id, value.title, value.venue, value.city, value.date,
        value.startAt ?? `${value.date}T00:00:00.000Z`, value.price, value.status,
        value.ownerId ?? null,
      );
      return this.findById(value.id);
    },
    async deleteById(id) {
      const result = database.prepare('DELETE FROM events WHERE id = ?').run(id);
      return result.changes > 0;
    },
  };

  const ticketTiers = {
    async findById(id) {
      const row = database.prepare(`
        SELECT id, event_id, name, price_cents, capacity, sold
        FROM ticket_tiers
        WHERE id = ?
      `).get(id);
      if (!row) return null;
      return {
        id: row.id,
        eventId: row.event_id,
        name: row.name,
        price: row.price_cents,
        quantity: row.capacity,
        remaining: row.capacity - row.sold,
      };
    },
    async list(predicate = () => true) {
      const rows = database.prepare(`
        SELECT id, event_id, name, price_cents, capacity, sold
        FROM ticket_tiers
        WHERE 1 = ?
      `).all(1);
      return rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        name: row.name,
        price: row.price_cents,
        quantity: row.capacity,
        remaining: row.capacity - row.sold,
      })).filter(predicate);
    },
    async save(value) {
      const sold = value.quantity - value.remaining;
      database.prepare(`
        INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          event_id = excluded.event_id,
          name = excluded.name,
          price_cents = excluded.price_cents,
          capacity = excluded.capacity,
          sold = excluded.sold
      `).run(value.id, value.eventId, value.name, value.price, value.quantity, sold);
      return this.findById(value.id);
    },
    async deleteById(id) {
      const result = database.prepare('DELETE FROM ticket_tiers WHERE id = ?').run(id);
      return result.changes > 0;
    },
  };

  const ticketWaitlist = {
    async join(value) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const existingOffer = database.prepare(`
          SELECT 1 FROM bookings
          WHERE ticket_tier_id = ? AND attendee_id = ? AND status = 'waitlist_offered'
          LIMIT 1
        `).get(value.ticketTierId, value.attendeeId);
        if (existingOffer) {
          database.exec('ROLLBACK');
          return null;
        }
        const inserted = database.prepare(`
          INSERT INTO ticket_waitlist_entries (id, ticket_tier_id, attendee_id, quantity, position)
          SELECT ?, ?, ?, ?, COALESCE(MAX(position) + 1, 0)
          FROM ticket_waitlist_entries
          WHERE ticket_tier_id = ?
          ON CONFLICT(ticket_tier_id, attendee_id) DO NOTHING
        `).run(
          randomUUID(),
          value.ticketTierId,
          value.attendeeId,
          value.quantity,
          value.ticketTierId,
        );
        if (inserted.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }
        const row = database.prepare(`
          SELECT id, ticket_tier_id, attendee_id, quantity, position
          FROM ticket_waitlist_entries
          WHERE ticket_tier_id = ? AND attendee_id = ?
        `).get(value.ticketTierId, value.attendeeId);
        database.exec('COMMIT');
        return {
          id: row.id,
          ticketTierId: row.ticket_tier_id,
          attendeeId: row.attendee_id,
          quantity: row.quantity,
          position: row.position,
        };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async findByTier(ticketTierId) {
      return database.prepare(`
        SELECT id, ticket_tier_id, attendee_id, quantity, position
        FROM ticket_waitlist_entries
        WHERE ticket_tier_id = ?
        ORDER BY position ASC
      `).all(ticketTierId).map((row) => ({
        id: row.id,
        ticketTierId: row.ticket_tier_id,
        attendeeId: row.attendee_id,
        quantity: row.quantity,
        position: row.position,
      }));
    },
  };

  const bookings = {
    async findById(id) {
      const row = database.prepare(`
        SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
               amount_cents, status, expires_at, promoted_booking, checked_in_at
        FROM bookings
        WHERE id = ?
      `).get(id);
      return bookingRowToValue(row);
    },
    async checkIn(id, eventId, checkedInAt) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const row = database.prepare(`
          SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
                 amount_cents, status, expires_at, promoted_booking, checked_in_at
          FROM bookings WHERE id = ? AND event_id = ?
        `).get(id, eventId);
        if (!row) {
          database.exec('ROLLBACK');
          return null;
        }
        if (row.status === 'checked_in') {
          database.exec('COMMIT');
          return { booking: bookingRowToValue(row), alreadyCheckedIn: true };
        }
        if (row.status !== 'paid') {
          database.exec('ROLLBACK');
          return { booking: bookingRowToValue(row), alreadyCheckedIn: false };
        }
        const result = database.prepare(`
          UPDATE bookings
          SET status = 'checked_in', checked_in_at = COALESCE(checked_in_at, ?)
          WHERE id = ? AND event_id = ? AND status = 'paid'
        `).run(checkedInAt, id, eventId);
        if (result.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }
        const updated = database.prepare(`
          SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
                 amount_cents, status, expires_at, promoted_booking, checked_in_at
          FROM bookings WHERE id = ?
        `).get(id);
        database.exec('COMMIT');
        return { booking: bookingRowToValue(updated), alreadyCheckedIn: false };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async list(predicate = () => true) {
      const rows = database.prepare(`
        SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
               amount_cents, status, expires_at, promoted_booking, checked_in_at
        FROM bookings
        WHERE 1 = ?
      `).all(1);
      return rows.map(bookingRowToValue).filter(predicate);
    },
    async save(value) {
      database.prepare(`
        INSERT INTO bookings (
          id, event_id, attendee_id, ticket_tier_id, quantity,
          amount_cents, status, expires_at, promoted_booking
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          event_id = excluded.event_id,
          attendee_id = excluded.attendee_id,
          ticket_tier_id = excluded.ticket_tier_id,
          quantity = excluded.quantity,
          amount_cents = excluded.amount_cents,
          status = excluded.status,
          expires_at = excluded.expires_at,
          promoted_booking = excluded.promoted_booking
      `).run(
        value.id,
        value.eventId,
        value.attendeeId,
        value.ticketTierId,
        value.quantity,
        value.amount,
        value.status,
        value.expiresAt ?? null,
        value.promotedBooking ?? null,
      );
      return this.findById(value.id);
    },
    async createWithTicketReservation(value) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const queued = database.prepare(`
          SELECT 1 FROM ticket_waitlist_entries WHERE ticket_tier_id = ? LIMIT 1
        `).get(value.ticketTierId);
        if (queued) {
          database.exec('ROLLBACK');
          return null;
        }

        const reservation = database.prepare(`
          UPDATE ticket_tiers
          SET sold = sold + ?
          WHERE id = ? AND event_id = ? AND sold + ? <= capacity
        `).run(value.quantity, value.ticketTierId, value.eventId, value.quantity);

        if (reservation.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }

        database.prepare(`
          INSERT INTO bookings (
            id, event_id, attendee_id, ticket_tier_id, quantity,
            amount_cents, status, expires_at, promoted_booking
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          value.id,
          value.eventId,
          value.attendeeId,
          value.ticketTierId,
          value.quantity,
          value.amount,
          value.status,
          value.expiresAt ?? null,
          value.promotedBooking ?? null,
        );
        database.exec('COMMIT');
        return this.findById(value.id);
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async markPaidWithPayment(payment, now) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const transition = database.prepare(`
          UPDATE bookings
          SET status = 'paid'
          WHERE id = ? AND status = 'held' AND expires_at > ?
        `).run(payment.bookingId, now);
        if (transition.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }
        database.prepare(`
          INSERT INTO payments (id, booking_id, amount_cents, status, method)
          VALUES (?, ?, ?, ?, ?)
        `).run(
          payment.id,
          payment.bookingId,
          payment.amount,
          payment.status,
          payment.method,
        );
        const bookingRow = database.prepare(`
          SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
                 amount_cents, status, expires_at, promoted_booking
          FROM bookings WHERE id = ?
        `).get(payment.bookingId);
        database.exec('COMMIT');
        return {
          booking: bookingRowToValue(bookingRow),
          payment: {
            id: payment.id,
            bookingId: payment.bookingId,
            amount: payment.amount,
            status: payment.status,
            method: payment.method,
          },
        };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async cancelWithRefund(id, refundAmount, createdAt, offerExpiresAt) {
      if (!Number.isSafeInteger(refundAmount) || refundAmount < 0) {
        throw new TypeError('Refund amount must be non-negative integer cents.');
      }

      database.exec('BEGIN IMMEDIATE');
      try {
        const row = database.prepare(`
          SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
                 amount_cents, status, expires_at, promoted_booking
          FROM bookings
          WHERE id = ?
        `).get(id);
        if (!row || (row.status !== 'held' && row.status !== 'paid')) {
          database.exec('ROLLBACK');
          return null;
        }

        const transition = database.prepare(`
          UPDATE bookings
          SET status = 'cancelled', promoted_booking = NULL
          WHERE id = ? AND status = ?
        `).run(id, row.status);
        if (transition.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }

        releaseReservedTickets(row.ticket_tier_id, row.quantity);

        let refund = null;
        if (row.status === 'paid') {
          const refundId = randomUUID();
          database.prepare(`
            INSERT INTO refunds (id, booking_id, amount_cents, created_at)
            VALUES (?, ?, ?, ?)
          `).run(refundId, id, refundAmount, createdAt);
          refund = {
            id: refundId,
            bookingId: id,
            amount: refundAmount,
            createdAt,
          };
        }

        const cancelledBooking = {
          id: row.id,
          eventId: row.event_id,
          attendeeId: row.attendee_id,
          ticketTierId: row.ticket_tier_id,
          quantity: row.quantity,
          amount: row.amount_cents,
          status: 'cancelled',
          expiresAt: row.expires_at,
          promotedBooking: null,
        };
        const nextOffer = offerNextWaitlisted(row.ticket_tier_id, offerExpiresAt);
        database.exec('COMMIT');
        return { booking: cancelledBooking, refund, nextOffer };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async processExpiredBookings(now, offerExpiresAt) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const expiredHolds = database.prepare(`
          SELECT id, ticket_tier_id, quantity
          FROM bookings
          WHERE status = 'held' AND expires_at <= ?
          ORDER BY expires_at ASC, id ASC
        `).all(now);
        const offers = [];
        for (const row of expiredHolds) {
          const expired = database.prepare(`
            UPDATE bookings SET status = 'expired'
            WHERE id = ? AND status = 'held' AND expires_at <= ?
          `).run(row.id, now);
          if (expired.changes !== 1) continue;
          releaseReservedTickets(row.ticket_tier_id, row.quantity);
          offers.push(...offerNextWaitlisted(row.ticket_tier_id, offerExpiresAt));
        }

        const expiredRows = database.prepare(`
          SELECT id, ticket_tier_id, quantity
          FROM bookings
          WHERE status = 'waitlist_offered' AND expires_at <= ?
          ORDER BY expires_at ASC, id ASC
        `).all(now);
        for (const row of expiredRows) {
          const expired = database.prepare(`
            UPDATE bookings
            SET status = 'expired'
            WHERE id = ? AND status = 'waitlist_offered' AND expires_at <= ?
          `).run(row.id, now);
          if (expired.changes !== 1) continue;
          releaseReservedTickets(row.ticket_tier_id, row.quantity);
          offers.push(...offerNextWaitlisted(row.ticket_tier_id, offerExpiresAt));
        }
        database.exec('COMMIT');
        return { expiredCount: expiredHolds.length, offers };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async acceptWaitlistOffer(id, attendeeId, now, holdExpiresAt, offerExpiresAt) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const row = database.prepare(`
          SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
                 amount_cents, status, expires_at, promoted_booking
          FROM bookings WHERE id = ?
        `).get(id);
        if (!row || row.attendee_id !== attendeeId || row.status !== 'waitlist_offered') {
          database.exec('ROLLBACK');
          return null;
        }
        if (row.expires_at <= now) {
          const expired = database.prepare(`
            UPDATE bookings SET status = 'expired'
            WHERE id = ? AND status = 'waitlist_offered' AND expires_at <= ?
          `).run(id, now);
          if (expired.changes === 1) {
            releaseReservedTickets(row.ticket_tier_id, row.quantity);
            offerNextWaitlisted(row.ticket_tier_id, offerExpiresAt);
          }
          database.exec('COMMIT');
          return { expired: true };
        }

        const accepted = database.prepare(`
          UPDATE bookings
          SET status = 'held', expires_at = ?
          WHERE id = ? AND attendee_id = ? AND status = 'waitlist_offered'
            AND expires_at > ?
        `).run(holdExpiresAt, id, attendeeId, now);
        if (accepted.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }
        const booking = {
          ...bookingRowToValue(row),
          status: 'held',
          expiresAt: holdExpiresAt,
        };
        database.exec('COMMIT');
        return { booking, expired: false };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async declineWaitlistOffer(id, attendeeId, now, offerExpiresAt) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const row = database.prepare(`
          SELECT id, ticket_tier_id, quantity, attendee_id, status, expires_at
          FROM bookings WHERE id = ?
        `).get(id);
        if (!row || row.attendee_id !== attendeeId || row.status !== 'waitlist_offered') {
          database.exec('ROLLBACK');
          return null;
        }
        const status = row.expires_at <= now ? 'expired' : 'declined';
        const transition = database.prepare(`
          UPDATE bookings SET status = ?
          WHERE id = ? AND attendee_id = ? AND status = 'waitlist_offered'
        `).run(status, id, attendeeId);
        if (transition.changes !== 1) {
          database.exec('ROLLBACK');
          return null;
        }
        releaseReservedTickets(row.ticket_tier_id, row.quantity);
        const nextOffer = offerNextWaitlisted(row.ticket_tier_id, offerExpiresAt);
        const updatedRow = database.prepare(`
          SELECT id, event_id, attendee_id, ticket_tier_id, quantity,
                 amount_cents, status, expires_at, promoted_booking
          FROM bookings WHERE id = ?
        `).get(id);
        const booking = bookingRowToValue(updatedRow);
        database.exec('COMMIT');
        return { booking, nextOffer, expired: status === 'expired' };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async findRefundByBookingId(bookingId) {
      const row = database.prepare(`
        SELECT id, booking_id, amount_cents, created_at
        FROM refunds
        WHERE booking_id = ?
      `).get(bookingId);
      return row ? {
        id: row.id,
        bookingId: row.booking_id,
        amount: row.amount_cents,
        createdAt: row.created_at,
      } : null;
    },
    async deleteById(id) {
      const result = database.prepare('DELETE FROM bookings WHERE id = ?').run(id);
      return result.changes > 0;
    },
  };

  const staffAssignments = {
    async assign(eventId, staffId, assignedBy) {
      const result = database.prepare(`
        INSERT OR IGNORE INTO event_staff_assignments (event_id, staff_id, assigned_by)
        VALUES (?, ?, ?)
      `).run(eventId, staffId, assignedBy);
      return result.changes === 1;
    },
    async remove(eventId, staffId) {
      const result = database.prepare(`
        DELETE FROM event_staff_assignments WHERE event_id = ? AND staff_id = ?
      `).run(eventId, staffId);
      return result.changes === 1;
    },
    async isAssigned(eventId, staffId) {
      return Boolean(database.prepare(`
        SELECT 1 FROM event_staff_assignments WHERE event_id = ? AND staff_id = ?
      `).get(eventId, staffId));
    },
  };

  const payments = {
    async findById(id) {
      const row = database.prepare(`
        SELECT id, booking_id, amount_cents, status, method
        FROM payments
        WHERE id = ?
      `).get(id);
      if (!row) return null;
      return {
        id: row.id,
        bookingId: row.booking_id,
        amount: row.amount_cents,
        status: row.status,
        method: row.method,
      };
    },
    async list(predicate = () => true) {
      const rows = database.prepare(`
        SELECT id, booking_id, amount_cents, status, method
        FROM payments
        WHERE 1 = ?
      `).all(1);
      return rows.map((row) => ({
        id: row.id,
        bookingId: row.booking_id,
        amount: row.amount_cents,
        status: row.status,
        method: row.method,
      })).filter(predicate);
    },
    async save(value) {
      database.prepare(`
        INSERT INTO payments (id, booking_id, amount_cents, status, method)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          booking_id = excluded.booking_id,
          amount_cents = excluded.amount_cents,
          status = excluded.status,
          method = excluded.method
      `).run(value.id, value.bookingId, value.amount, value.status, value.method);
      return this.findById(value.id);
    },
    async deleteById(id) {
      const result = database.prepare('DELETE FROM payments WHERE id = ?').run(id);
      return result.changes > 0;
    },
  };

  return {
    users,
    events,
    ticketTiers,
    ticketWaitlist,
    bookings,
    staffAssignments,
    payments,
    close() {
      database.close();
    },
  };
}
