# Project Milestones

The project is built in small, reviewable phases:

1. **Domain foundation:** define errors and IDs; implement inventory booking,
   cancellation, and stock validation.
2. **Waitlist:** support FIFO join, leave, duplicate prevention, and automatic
   promotion when a cancellation releases stock.
3. **Tests:** verify domain rules and edge cases with Node's built-in test runner.
4. **Performance:** compare `Array.find` and `Map.get` for booking lookup.
5. **Demo and health server:** demonstrate the booking flow and provide
   `GET /health`.
6. **Review and wrap-up:** document run commands and verify the project.

The detailed AI-assisted work log is in [ai-log.md](./ai-log.md).
