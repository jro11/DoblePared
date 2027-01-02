# Spec 06. Club operations

**Goal.** The club runs its day from one screen, and phone bookings and online bookings can never clash.

## Agenda

`adminGetAgenda` returns everything that occupies a court on one local day, including what passes midnight, plus live holds. It does not include `CANCELLED` or `EXPIRED`. Its courts are the active ones, plus an inactive one if it has something that day. On a closed day `opensMinute` and `closesMinute` are null.

The day of the agenda is the day of the club, not of the calendar. It goes from the closing time of the day before, if that one passes midnight, to its own closing time, or to midnight if it closes earlier. If Saturday closes at 01:30, something at 00:30 is in the agenda of Saturday, also a manual booking or a block. What goes from one day into the next one appears in both. The search filters by the calendar date of the start.

## Manual bookings and blocks

1. Staff create `MANUAL` (with a name) or `BLOCK` (with a reason in `notes`). Both are `CONFIRMED` at once and have no payment.
2. Start and end are multiples of 30 minutes, 30 minutes to 6 hours, up to 24 hours for a block. They may be outside opening hours and outside the booking window.
3. Without `priceCents`, the price is the sum of the price rules for the slots that are completely inside it, or 0 if there is none.
4. If it overlaps something, `SLOT_TAKEN`. Staff cannot step on a player who is paying.
5. The court is active. A new booking or block on an inactive court of the club is `VALIDATION_FAILED`; what it already had stays and can be changed or cancelled.

## Changes

1. `COMPLETED` and `NO_SHOW` only after the start. A mistake can be corrected between them until 7 days after the end of the booking; later, `INVALID_STATUS_TRANSITION`.
2. A job completes bookings 1 hour after they end if nobody marked them.
3. `balancePaid` records that the rest was paid at the club. It is a note, not a payment. Only for a booking in `CONFIRMED`, `COMPLETED` or `NO_SHOW`; for any other status, and for a block, `INVALID_STATUS_TRANSITION`.
4. Cancelling notifies the player if there is an email, and refunds in full.
5. Every action is written to `audit_log` with who did it. A change request with no field in it changes nothing and writes nothing.
6. An empty text in `notes` clears them. A field that is missing does not change. The notes of a block cannot be empty.

## Recurring bookings

1. Same weekday and hour, between two dates, 26 weeks at most. It creates all the bookings at once, as `MANUAL` rows with `series_id`.
2. With clashes and `skipConflicts = false`: nothing is created and `SERIES_CONFLICT` lists them. With `true`: the rest is created and `skipped` lists the ones left out.
3. Cancelling the series cancels only future bookings.
4. One of its bookings can be cancelled without touching the rest.

## Statistics

For a range of up to 92 local days:

- **Occupancy** = occupied minutes ÷ open minutes of the active courts. Blocks do not count in either part. Counts `CONFIRMED`, `COMPLETED` and `NO_SHOW`.
- Bookings, cancellations, no-shows, deposits collected and refunded, by day.
- Heat map of occupancy by weekday and hour.

Calculated with SQL in the club's time zone. No separate tables until it takes more than 300 ms with a year of data.

## Acceptance criteria

- **AC-06-01** Given a player paying for a slot, when staff add a manual booking there, then `SLOT_TAKEN`.
- **AC-06-02** Given a booking from 23:30 to 01:00, then it appears in the agenda of the day it starts.
- **AC-06-03** Given a 10-week series with 2 clashes, then by default nothing is created and both are listed; with `skipConflicts`, 8 are created.
- **AC-06-04** Given a series with past and future bookings, when cancelling it, then the past ones do not change.
- **AC-06-05** Given a future booking, when marking it as no-show, then `INVALID_STATUS_TRANSITION`.
- **AC-06-06** Given a day with known data, then occupancy equals the value calculated by hand in the test.
- **AC-06-07** Given an action by staff, then `audit_log` has who, what and when.
- **AC-06-08** Given a paid booking cancelled by the club 1 hour before, then it is refunded in full.
