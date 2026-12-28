# 01. Plan

The whole product is specified from the start and built without stopping, in five phases. A phase is not a release: it is a point where everything works together before more is built on top.

## Phases

| Phase | Result | Tasks | Gate |
|---|---|---|---|
| 0. Foundations | An empty product that builds, tests and runs from end to end | T-001 to T-005 | [Gate 0](review-gates.md#gate-0-foundations) |
| 1. A player can book | Guest books, pays with the simulation, cancels, gets a refund | T-101 to T-113 | [Gate 1](review-gates.md#gate-1-a-player-can-book) |
| 2. A club can work with it | Real Mercado Pago, emails, agenda, settings, recurring bookings, live updates | T-201 to T-208 | [Gate 2](review-gates.md#gate-2-a-club-can-work-with-it) |
| 3. What makes it stand out | Player benefits, statistics, private demo, hardening | T-301 to T-305 | [Gate 3](review-gates.md#gate-3-what-makes-it-stand-out) |
| 4. Ready to show | Accessibility, speed, measured numbers, README, case study | T-401 to T-403 | [Gate 4](review-gates.md#gate-4-ready-to-show) |

## Dependencies

```mermaid
flowchart TD
  subgraph P0[Phase 0]
    T001[001 Repo and CI] --> T002[002 Backend base] & T003[003 Frontend base] --> T004[004 First slice]
    T004 --> T005[005 New style]
  end
  subgraph P1[Phase 1]
    T101[101 Accounts API]
    T102[102 Account screens]
    T103[103 Club API] --> T104[104 Booking core]
    T105[105 Club page]
    T106[106 Payments, fake]
    T107[107 Booking screens]
    T109[109 Deployment]
    T112[112 Review fixes]
    T110[110 Booking limits]
    T111[111 Back and leaving the payment]
    T113[113 Closed demo]
    T108[108 Player journey]
  end
  T004 --> T101 & T103 & T106 & T109
  T005 --> T102 & T105 & T107
  T104 & T106 --> T112
  T107 & T109 & T112 --> T110
  T102 & T105 & T110 --> T111
  T101 & T111 --> T108
  T109 --> T113
  subgraph P2[Phase 2]
    T201[201 Mercado Pago]
    T202[202 Emails]
    T203[203 Agenda API]
    T204[204 Agenda screens]
    T205[205 Settings screens]
    T206[206 Real time]
    T207[207 Recurring]
    T208[208 Club journey]
  end
  T108 --> T201 & T202 & T203 & T204 & T205
  T203 & T204 --> T206
  T203 --> T207
  T201 & T202 & T205 & T206 & T207 --> T208
  subgraph P3[Phase 3]
    T301[301 Benefits API]
    T302[302 Benefits screens]
    T303[303 Statistics]
    T304[304 Demo]
    T305[305 Hardening]
  end
  T208 --> T301 & T302 & T303 & T304 & T305
  T109 --> T305
  T113 --> T304
  subgraph P4[Phase 4]
    T401[401 Accessibility and speed] & T402[402 Load tests] --> T403[403 README and case study]
  end
  T301 & T302 & T303 & T304 & T305 --> T401 & T402
```

## What can run at the same time

Tasks in the same row never touch the same files; it was checked by script against the **Owns** lists.

| Wave | Tasks | Notes |
|---|---|---|
| 1 | T-001 | Alone. Everything inherits from it |
| 2 | T-002, T-003 | |
| 3 | T-004 | Alone. Then **Gate 0** |
| 4 | T-103, T-106, T-101, T-005 | The owner approves T-005 by looking at it |
| 5 | T-104, T-105, T-107, T-102, T-109 | T-104 starts when T-103 is merged; the screens, when T-005 is |
| 6 | T-112, T-113, then T-110, then T-111 | T-112, T-110 and T-111 one after another: they touch the same files of `booking` |
| 7 | T-108, then T-114 | Then **Gate 1** |
| 8 | T-203, T-204, T-201, T-202 | |
| 9 | T-206, T-207, T-205 | |
| 10 | T-208 | Then **Gate 2** |
| 11 | T-301, T-302, T-303, T-304, T-305 | Then **Gate 3** |
| 12 | T-401, T-402 | T-402 may ask for backend changes |
| 13 | T-403 | Then **Gate 4** |

Start with 3 or 4 agents at once. The limit is not how many can write, but how much one person can review well. If pull requests pile up, start fewer.

## Critical path

T-001 → T-002 → T-004 → T-103 → **T-104** → T-108 → T-203 → T-206 → T-208 → phase 3 → T-401 → T-403.

If something is late, look here first. T-104 deserves the most care.

## If the scope has to shrink

Cut in this order, without breaking the rest: T-303 statistics, T-207 recurring bookings, benefits 2 and 3 of spec 09, T-206 real time. Never cut the concurrency tests, the refunds or the demo.

## Risks

| Risk | What we do |
|---|---|
| The OpenAPI generator does not get along with Spring Boot 4 | First thing T-001 tries. Way out: Spring Boot 4.1, or handwritten interfaces checked against the contract by a test |
| Models write code for old versions of Angular or Spring | Rule in `AGENTS.md`: look at current documentation. Gate 0 checks the style before it is copied everywhere |
| Undocumented behavior of Mercado Pago | T-201 tests the open questions in the sandbox. Reconciliation covers what we do not foresee |
| Agents change the contract to get out of trouble | Only the orchestrator edits `docs/` |
| Everything works separately and fails together | T-108 and T-208 are complete journeys without mocks |
| The author cannot explain the code | Questions at each gate. They are not optional |
