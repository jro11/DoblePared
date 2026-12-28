# T-114. The simulator remembers its orders

| | |
|---|---|
| Phase | 1 |
| Specs | [04](../specs/04-payments.md) |
| Depends on | T-106, T-111 |
| Unblocks | Gate 1 |
| Model | strong |
| Size | S |
| Branch | `feature/T-114-simulator-remembers` |

The fake provider keeps its orders in memory. After a restart of the backend, an open payment answers "No encontramos esa orden" and cannot be finished, and the refund of a booking paid before the restart fails with `OrderNotFoundException` and stays `PENDING`. A real provider does not forget. It was found while preparing Gate 1, and every update of the demo would cause it. The owner approved this task on 2026-12-28.

## Owns

You may create and edit only these paths:

- `backend/src/main/java/com/courtbooking/payment/internal/fake/**`
- `backend/src/main/java/com/courtbooking/payment/internal/PaymentStore.java`, only to read
- One new file in `backend/src/main/java/com/courtbooking/payment/internal/`, only if the package `fake` needs it to reach that read
- `backend/src/test/java/com/courtbooking/payment/**`
- `frontend/public/i18n/dev-checkout/**`, and the tests of `frontend/src/app/features/dev-checkout/**` if they check that text

## Do

1. When the fake does not have an order in memory, it rebuilds it from the table `payment`, as spec 04, *Fake*, says. It applies to everything that looks for an order: the buttons of the simulator, `getOrder`, `findOrder`, `refund`, and `createCheckout` for a payment that already has one.
2. No new table, no migration, no new dependency, and no change in `PaymentProcessor`, `RefundSender`, `Reconciliation` or the port `PaymentGateway`.
3. No SQL runs while the lock of the fake is held. An order that is already in memory always wins over what was read: two threads that rebuild the same order at once end with one, and never undo a payment or a refund that the other one just did.
4. What the tests use to make the fake fail, lose answers, wait and count calls keeps working as today.
5. The text `notFoundDescription` of the simulator stops blaming a restart, in both languages: "Puede que el link esté mal. Reservá el horario de nuevo."

## Acceptance criteria

Each one has a test with its id in the name.

- **AC-04-12** Given an open payment and a fake that lost its memory, when the player approves it, then the booking is `CONFIRMED`; when they reject it, the slot is free again; and when the hold had expired, it follows the rules of a late payment.
- **AC-04-13** Given a booking paid before the fake lost its memory, when it is cancelled in time, then the refund is `SUCCEEDED` and the payment `REFUNDED`. A refund that was already `PENDING` with failed attempts finishes on its next attempt.
- **AC-04-14** Given a finished order and a fake that lost its memory, then the opposite outcome is a `CONFLICT` and changes nothing, and an order already refunded is not refunded again. An order that no payment has is still `NOT_FOUND`.

## Verify

Run it and paste the result in the pull request.

- [ ] `cd backend && ./mvnw verify`, and the test of point 3 with parallel calls 20 times in a row
- [ ] Each new test fails without the change
- [ ] `cd frontend && npm run check`
- [ ] With the verify skill, a **real** restart: open a payment, stop and start the application, and pay it; and cancel a booking that was paid before the restart, until the page says the money was returned
- [ ] The *Definition of done* in `AGENTS.md`

## Notes

- `FakeGateway.reset()` leaves the fake as a restart does. It is enough for the tests; the real restart is checked by hand.
- An order that was approved in memory when the process died, before anything was written, comes back open and the player can pay it again. That is accepted: no real money is involved.
- The jobs only run every so often. In the real application, wait for the condition instead of assuming that the refund is immediate.
