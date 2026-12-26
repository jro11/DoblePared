# Spec 07. Player screens

**Goal.** From a WhatsApp link to a paid deposit in under a minute, on a mid-range phone and mobile data.

## Routes

| Route | Screen |
|---|---|
| `/` | What this is, clubs, and access to the demo when enabled |
| `/clubes` | Clubs, filter by sport, and by city when there are clubs in more than one |
| `/c/:slug` | **Club page: the main screen** |
| `/reservar` | Details and payment for the selected slot |
| `/reserva/:reference/estado` | Return from checkout: waits for the confirmation |
| `/reserva/:reference` | See and cancel a booking |
| `/dev/checkout/:orderId` | Fake payment, only with that provider |
| `/legal/privacidad`, `/legal/terminos` | Privacy and terms |

Paths stay in Spanish in both languages: a shared link must not depend on who opens it.

## Club page

**Phone (starts at 360 px)**

1. Header: club name, address (opens the map), phone, language toggle.
2. Day strip: today, tomorrow and the following days, scrollable, with the days outside the window marked.
3. Sport filter, only if there is more than one. Each sport has its own court in the header and its own color; changing sport changes both.
4. List by **hour**. Each row is a start time and, beside it, all the courts of that sport at that hour: the free ones with their price, the others with "Ocupado" or "Reservándose". A court without a slot that starts at that hour is left out of the row, because calling it taken would be false. Players think "at eight", not "court 3".
5. Choosing a slot opens a bottom bar with court, hour, price, deposit and "Reservar". The bar does not hide the list.

**From 700 px**: the same list by hour, with the header on the left and the courts side by side on the right. With many courts they continue on a second line inside the same hour. Never horizontal scroll.

Selected day, sport and slot live in the URL, so refreshing or sharing keeps them:

| Parameter | Value |
|---|---|
| `dia` | The local date asked to `getAvailability`: `2027-01-10` |
| `deporte` | `padel`, `futbol5` or `tenis` |
| `cancha` | Id of the court |
| `hora` | Start of the slot in the time of the club: `19:30` |

"Reservar" goes to `/reservar?club=<slug>&dia=…&cancha=…&hora=…`, with the same values. `/reservar` asks for the club and that day again: prices and state never travel in the URL. A value that is wrong or no longer exists is ignored on the club page; in `/reservar` it leads back to the club page of that day.

**States.** Loading: skeleton with the shape of the list. Closed that day: says so and offers the next open day. Everything taken: says so, offers the next day with free slots and, for registered players, the alert. Error: message with "Reintentar". Unknown club: a 404 page with a link to the list.

**Real time.** An `EventSource` to the stream. When an event arrives for the visible day, ask again without flicker and without moving the scroll. If the selected slot stops being free, say it and clear the selection. If the stream drops, reconnect, and refresh when the tab becomes visible.

## Going back

An arrow at the top left of the content, always in the same place, with the name of where it goes. It is a real link to a fixed place, not the history of the browser: whoever opens a club from WhatsApp has no page before it, and after paying, "back" would be the payment.

| Screen | Arrow |
|---|---|
| Club page | "Clubes" → `/clubes` |
| `/reservar` | "Horarios" → the club page with the same day and sport. It replaces "Cambiar horario" |
| `/reserva/:reference` | The name of the club → its page |
| Log in, create account, recover the password | The page the player came from, if it is one of ours (`returnUrl`), or "Inicio" |

The home page, the list of clubs and the screens after the payment do not have it.

## Details and payment

- From 900 px, `/reservar` and the two pages of `/reserva` are centered, 1120 px at most, in two columns: the form or the state on the left and the summary of the booking on the right. Below that, one column.
- Summary always visible: club, court, day and hour, price, **what is paid now** and **what is paid at the club**.
- Name, email, phone. Filled in for registered players. The email says why it is needed.
- Cancellation policy in one sentence with the real date: "Podés cancelar con devolución hasta el sábado 9 a las 19:30." If that moment already passed: "Esta reserva no tiene devolución."
- Button "Pagar seña de $ 9.600". It is busy while working and cannot be pressed twice; the same `Idempotency-Key` is used until the attempt ends.
- `SLOT_TAKEN` → back to the club page with that day and sport, a clear message (a toast, which survives the change of page) and the details kept. They are kept only in memory: name, email and phone never go to the storage of the browser or to a URL.
- `RATE_LIMITED` → stays on the page with the slot and the details. Next to the button: "Tenés reservas sin pagar o hiciste muchos intentos seguidos. Pagá las pendientes o esperá unos minutos y probá de nuevo." / "You have unpaid bookings or made too many attempts in a row. Pay for the pending ones, or wait a few minutes and try again."

## Return from checkout

Never says "confirmed" because of the URL; it asks the server.

The provider sends the player back without the manage token, and on a phone often in another tab. So, before leaving for the checkout, `/reservar` keeps the reference and its token in `localStorage`. `/reserva/:reference/estado` and `/reserva/:reference` use the token of the fragment, or that one. It is deleted after 24 hours: from then on, the link of the email. Nothing else of the booking is kept. Without a token, and if the registered owner is not logged in, the page explains that the email has the link and offers to send it again (`/arrepentimiento`). It never says whether the reference exists.

| Booking | Shows |
|---|---|
| `PENDING_PAYMENT` | "Estamos confirmando tu pago", with the time left. After 60 s: "Está tardando más de lo normal. Te avisamos por mail", and a button to check again. Always "Cancelar y elegir otro horario", with "Si ya pagaste, te devolvemos la seña completa." It cancels with `unpaidOnly` and goes to the schedule of that day and sport. If the payment had just been approved, it shows the confirmation |
| `CONFIRMED` | Confirmation: court lines drawn once, hour in large type, "Agregar al calendario", "Compartir por WhatsApp", offer to create an account |
| `EXPIRED`, nothing charged (rejected, abandoned or out of time) | Nothing: it goes straight to the club page with that day and sport, and the message "No se completó el pago. El horario volvió a quedar libre." |
| `EXPIRED` or `CANCELLED` with a late payment | What happened, that the money is on its way back, and "Elegir otro horario", with that day and sport |

## Booking page

Everything about the booking, its state and, if possible, "Cancelar reserva". The dialog says exactly what will be refunded before confirming.

A booking that is `CANCELLED` or `EXPIRED` does not show what is paid at the club, here or in `/estado`: nothing is owed any more. The price and what happened to the deposit stay.

## Consumer law

The footer of every page, and the home page in a visible place, has a link called **"Botón de arrepentimiento"**. Argentina's Disposición 954/2025 requires it for sales at a distance, without registration or extra steps. It leads to a form: reference and email → sends the manage link again. How the right applies to a court booked for a fixed date is a question for a professional before charging real customers.

## Language

- Spanish by default. If the browser prefers English on the first visit, English.
- The toggle is on every page, changes everything at once without reloading and without losing what was typed. It is remembered in the browser and in the profile.
- `<html lang>` and the page title change too.

## Acceptance criteria

- **AC-07-01** On a 360 × 740 screen, a guest books with the fake payment from the club link, using at most 6 taps besides typing.
- **AC-07-02** The language changes in the middle of the form and the data stays.
- **AC-07-03** The browser is in Madrid and the club in Córdoba: the hours are Córdoba's.
- **AC-07-04** Someone takes the selected slot: the page shows it without refreshing, and clears the selection.
- **AC-07-05** Two people pay for the same slot: the second sees a clear message and other hours.
- **AC-07-06** The return page opened by hand on an unpaid booking does not say it is confirmed.
- **AC-07-07** The whole journey works with the keyboard only, and axe finds no serious problem on any page.
- **AC-07-08** Loading, empty, error and success of each screen have a component test.
- **AC-07-09** No horizontal scroll from 320 px, and nothing breaks with the text at 200 %.
- **AC-07-10** Lighthouse mobile on the club page: Performance ≥ 90, Accessibility ≥ 95.
- **AC-07-11** When a booking is rejected with `RATE_LIMITED`, the screen says why and what to do in both languages, and the slot and the typed details stay.
- **AC-07-12** Each screen of the table *Going back* has the arrow with the name of its destination, and it leads there also when the page was opened from a link. From `/reservar`, the day and the sport are kept.
- **AC-07-13** After a rejected payment the player is on the schedule of that day and sport, with the message, without pressing anything else.
- **AC-07-14** From the waiting screen, "Cancelar y elegir otro horario" leaves the player on the schedule of that day and sport, with the slot free. If the payment was approved in the meantime, the confirmation is shown.
- **AC-07-15** A cancelled or expired booking does not show an amount to pay at the club, on any of its two pages.
