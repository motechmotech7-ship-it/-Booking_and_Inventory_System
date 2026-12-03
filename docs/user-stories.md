# User Stories

1. As a customer, I can book an available item so its stock decreases by one.
2. As a customer, I cannot book an item with no remaining stock and receive the
   `SOLD_OUT` error.
3. As a customer, I can cancel an active booking so its stock is released.
4. As a customer, I can join or leave an item's first-in-first-out waitlist.
5. As a customer on the waitlist, I am automatically promoted when a booking is
   cancelled and stock becomes available.
6. As a customer, I cannot join the same item's waitlist more than once at a
   time.
7. As a caller, I can look up bookings by ID using a `Map`.
8. As an operator, I can check server liveness through `GET /health`, which
   returns `{"status":"ok"}`.
