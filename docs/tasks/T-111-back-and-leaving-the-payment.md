# T-111. Going back, and leaving the payment

| | |
|---|---|
| Phase | 1 |
| Specs | [07](../specs/07-player-web.md), [03](../specs/03-availability-and-booking.md) |
| Depends on | T-102, T-105, T-107, T-110, T-112 |
| Unblocks | T-108 |
| Model | strong |
| Size | M |
| Branch | `feature/T-111-back-and-leaving-the-payment` |

The owner tried the screens on 2026-12-23 and missed two things: a way back that is not the menu, and a clean way out of a payment that is rejected or no longer wanted.

## Owns

You may create and edit only these paths:

- `frontend/src/app/features/booking/**`, `frontend/src/app/features/club/**`, `frontend/src/app/features/auth/**`, `frontend/src/app/features/dev-checkout/**`
- `frontend/src/app/shared/ui/back-link/**`, a new component, and `frontend/src/app/features/dev-ui/**` to show it
- `frontend/src/app/shared/layouts/player-layout/**` and `frontend/src/app/shared/layouts/layouts.spec.ts`, only if the arrow needs it
- `frontend/public/i18n/{booking,club,auth,dev-checkout,common}/**`
- `backend/src/main/java/com/courtbooking/booking/**` and its tests, except `booking/internal/terms/**` (T-301)
- `docs/contracts/openapi.yaml`, only the parameter `unpaidOnly` of `cancelBooking`, in its own commit
- `.claude/skills/verify/journeys/**` and your row in `.claude/skills/verify/SKILL.md`

## Do

1. The arrow of spec 07, *Going back*, as one shared component.
2. `cancelBooking` for a booking that is not paid yet, as spec 03, *Cancellation*, says. Look at every place that reacts to a cancellation: today a booking can only be cancelled after it was confirmed.
3. A payment that ends without money takes the player back to the schedule (spec 07, *Return from checkout*).
4. The waiting screen and the simulator offer "Cancelar y elegir otro horario". In the simulator, "Rechazar" becomes "Simular tarjeta rechazada".
5. A cancelled or expired booking stops showing "Saldo en el club" (spec 07, *Booking page*).
6. A unit test of `BookingRateLimiter` for the limit of live holds per IP with parallel calls. The one that goes through HTTP only notices a missing lock in about half of its runs; this one has to notice it every time.

## Acceptance criteria

Each one has a test with its id in the name.

- **AC-03-19** Given a booking waiting for its payment, when the player cancels it, then it is `CANCELLED`, the slot is free at once and there is no refund; if the money arrives later, it is refunded in full and the booking stays `CANCELLED`.
- **AC-03-20** Given `unpaidOnly` and a payment that was approved just before, then `CANCELLATION_NOT_ALLOWED`, and the booking stays `CONFIRMED`. Cancelling and approving at the same moment never leave money without a booking or a refund.
- **AC-07-12** Each screen of the table *Going back* has the arrow with the name of its destination, and it leads there also when the page was opened from a link. From `/reservar`, the day and the sport are kept.
- **AC-07-13** After a rejected payment the player is on the schedule of that day and sport, with the message, without pressing anything else.
- **AC-07-14** From the waiting screen, "Cancelar y elegir otro horario" leaves the player on the schedule of that day and sport, with the slot free. If the payment was approved in the meantime, the confirmation is shown.
- **AC-07-15** A cancelled or expired booking does not show an amount to pay at the club, on any of its two pages.

## Verify

Run it and paste the result in the pull request.

- [ ] `cd backend && ./mvnw verify`, and the parallel test of AC-03-20 20 times in a row
- [ ] The test of point 6 failing 10 times out of 10 without the lock, and passing with it
- [ ] `cd frontend && npm run check`
- [ ] The verify skill, with a journey for each way out: rejected, cancelled while waiting, cancelled in the simulator
- [ ] Screenshots at 390 and 1280 px, in both languages, for the owner to judge
- [ ] The *Definition of done* in `AGENTS.md`
