# Spec 08. Admin screens

**Goal.** Whoever is at the counter answers "is there a court at nine?" in two seconds and books it in ten.

## Routes

`/admin` sends to the user's club, or lets them choose. `/admin/:clubId/` has `agenda`, `reservas`, `turnos-fijos`, `estadisticas` (owner) and `configuracion/{club,canchas,horarios,precios,equipo}` (owner edits, staff reads; team only for the owner).

Guards improve the experience; the backend is what protects.

## Agenda

- **Desktop and tablet:** courts as columns, hours as rows, one block per booking. A line marks the current time and the view opens there.
- **Phone:** one court at a time with tabs, which also opens at the current time, or a list of what comes next.
- Each block has hour, name and state. By kind: online, manual, recurring, block. By state: paying (with the time left), confirmed, completed, no-show. Text or an icon, not only color.
- A block is not a booking: it has no state on the screen and does not count in the number of bookings.
- Pressing an empty space opens "Nueva reserva" with court and hour filled in. Pressing a booking opens a side panel with its details and actions.
- Actions: mark as completed or no-show, record the balance, add a note, WhatsApp (`wa.me` with a message ready), cancel (says what is refunded).
- Refreshes by itself with the stream. It never closes a panel someone is typing in.
- Today, previous, next and a date picker. Arrow keys change the day.

## Bookings

Table with search by reference, name, email or phone; filters by date and state; pagination. Filters live in the URL. On a phone, a list.

## Recurring bookings

List and form. With clashes, shows them and offers "Crear las demás" or to change the time.

## Settings

- **Courts:** list, create, edit, deactivate, with a warning if there are future bookings. The warning says how many the court has from today on, blocks included (`adminListBookings` with `courtId`, `from` and the statuses `CONFIRMED` and `PENDING_PAYMENT`), and that they stay in the agenda.
- **Hours:** one row per weekday, closed or from–to, "copy to every day". The end accepts hours after midnight and says "(del día siguiente)".
- **Prices:** list of rules plus a **weekly preview** with the resulting price of each slot, so the effect of a rule is visible before saving. Slots without a price are marked "No se puede reservar".
- **Club:** data and policy, each value explained with an example: "Con 30 %, un turno de $ 32.000 tiene una seña de $ 9.600."
- **Team:** add by email, remove.

The weekly preview uses the same rules as spec 02. Both sides are tested with the shared cases in `docs/contracts/pricing-cases.json`, so they cannot drift apart.

## Statistics

Range (7, 30, 90 days, custom), four figures with a comparison to the previous period, occupancy by day, heat map by weekday and hour. Every chart has an equivalent table. If there is no data, says what will be here.

## Acceptance criteria

- **AC-08-01** From the agenda, a manual booking takes at most 3 interactions besides typing the name.
- **AC-08-02** Booking an hour that a player took a moment ago shows the clash, and the form keeps the data.
- **AC-08-03** STAFF does not see statistics or team, and settings are read-only.
- **AC-08-04** A new online booking appears in the open agenda without refreshing.
- **AC-08-05** The weekly preview gives the same prices as the backend for all the shared cases.
- **AC-08-06** Leaving a form with changes asks before losing them.
- **AC-08-07** The agenda can be used with the keyboard, and a screen reader says court, hour, name and state of each booking.
- **AC-08-08** With 8 courts and 80 bookings, the agenda renders in under 200 ms on a mid-range laptop.
- **AC-08-09** Every screen has its four states.
