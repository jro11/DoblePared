---
name: verify
description: Starts the database, backend and frontend of this worktree on their own ports with the sample data, walks through the affected journey in a real browser at 390 and 1280 px in Spanish and English with screenshots, and stops everything. Use it before saying that any task is done, or when asked to run, try or show the application.
---

# Verify in the real application

Run every command from the root of your worktree, in Bash (Git Bash on Windows). You need Docker running, Node 24 and JDK 25 (`JAVA_HOME` points to it).

## 1. Prepare, once per worktree

```bash
bash scripts/worktree-setup.sh
(cd e2e && npm ci && npx playwright install chromium)
```

The first command creates `.env` with free ports and a Compose project of its own, so you do not touch the database or the ports of another agent. You do not need to read or edit `.env`.

## 2. Start

```bash
node .claude/skills/verify/app.mjs start
```

It waits until everything answers, and prints the addresses of the app, the API and the emails. If something fails, it shows the end of the log and stops what it started. The logs are in `.claude/skills/verify/.run/`.

The backend loads the sample data by itself: **Club Demo** (two padel courts and one for 5-a-side), **Club Norte** (padel and tennis), and the accounts `owner@example.com`, `staff@example.com` and `player@example.com` with the password `demo-password`. There are no bookings: a journey creates the ones it needs.

After changing backend code, stop and start again. The frontend reloads by itself.

## 3. Walk through the journey

```bash
node .claude/skills/verify/walk.mjs clubs payment
```

Each journey runs four times: 390 and 1280 px, in Spanish and in English, with the browser in the time zone of Madrid. It fails if a step fails, and also if there is an error in the console, horizontal scroll or a text without translation.

| Journey | What it covers | Run it if you touch |
|---|---|---|
| `clubs` | `/clubes` with the sample data, filter by sport, change of language, way to the page of the club | Clubs, layout, shared components, translations |
| `payment` | A real booking made through the API, the simulated checkout, paying (confirmed) and rejecting (redirect to schedule) | Booking, payments, `/dev/checkout` |
| `booking` | Full booking flow from `/clubes` and `/c/club-demo` through `/reservar`, simulated payment, `/reserva/:ref/estado` confirmation, `/reserva/:ref` detail, and cancellation | Booking screens, checkout, status, detail, cancellation |
| `payment-exits` | Back-link arrows across club, `/reservar`, `/ingresar`, and `/reserva/:ref`, plus all three payment exits (declined card, cancelled in simulator, cancelled while waiting) and hiding club balance on cancelled bookings | Back links, unpaid cancellation, `/dev/checkout`, `/reserva/:ref/estado`, `/reserva/:ref` |
| `admin-agenda` | Owner sign-in to `/admin/:clubId/agenda`, creating a manual booking, side panel note and cancellation with refund preview, and searching in `/admin/:clubId/reservas` | Admin agenda, manual booking dialog, detail drawer, bookings table |

Not covered, because it does not exist yet on `develop`: the account screens, the home page, the rest of the club panel (series, stats, settings) and the emails.

**Your feature is not in the table?** Add `.claude/skills/verify/journeys/<feature>.mjs` and its row here, and take it out of the list above. Copy the shape of `clubs.mjs`: a function that receives `page`, `api` (calls the API with the cookies of the browser), `shot(name)`, `expect`, `lang` and `width`. Go the way a person goes, with clicks and not with addresses, and take a screenshot of each screen you changed.

**Then open the screenshots and look at them**, in `.claude/skills/verify/.run/<journey>/`. The script does not see a wrong color, a cut text or an ugly screen. Compare them with `docs/design/`.

This does not replace what your task asks for besides: keyboard, text at 200 %, axe, Firefox, the four states.

## 4. Stop

```bash
node .claude/skills/verify/app.mjs stop --wipe
```

It stops the backend and the frontend and removes the containers with the data of this worktree. Without `--wipe` the data stays for the next start. Do it also when the verification fails: other agents need the memory.

## 5. Evidence for the pull request

Under a heading `## Verified in the application`:

1. The commit you verified and the commands you ran.
2. The table that `walk.mjs` printed, as it is, also if a row failed.
3. The full path of the folder with the screenshots, and in one line per screen what you saw in them. `gh` cannot upload images; do not commit them.
4. What you did not check, and why.

If you change the code afterwards, verify again.
