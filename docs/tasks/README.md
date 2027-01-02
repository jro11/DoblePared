# Tasks

One file per task, written so an agent can work with it alone. The orchestrator updates the **Status** column; nobody else edits this folder.

`strong`: the best model available. `standard`: a faster or cheaper one is enough. Sizes compare tasks with each other: S, M, L.

## Phase 0. Foundations

| Task | Title | Depends on | Model | Size | Status |
|---|---|---|---|---|---|
| [T-001](T-001-repo-setup.md) | Repository, tools and CI | – | strong | M | done |
| [T-002](T-002-backend-foundation.md) | Backend foundations | T-001 | strong | L | done |
| [T-003](T-003-frontend-foundation.md) | Frontend foundations | T-001 | strong | L | done |
| [T-004](T-004-walking-skeleton.md) | First complete slice | T-002, T-003 | strong | S | done |
| [T-005](T-005-blue-court.md) | New visual style | T-004 | strong | L | done |

## Phase 1. A player can book

| Task | Title | Depends on | Model | Size | Status |
|---|---|---|---|---|---|
| [T-101](T-101-identity-backend.md) | Accounts and session | T-004 | strong | M | done |
| [T-102](T-102-auth-frontend.md) | Account screens, home and legal pages | T-005 | standard | M | done |
| [T-103](T-103-club-backend.md) | Club settings and prices | T-004 | standard | M | done |
| [T-104](T-104-booking-core.md) | Availability, holds and bookings | T-103 | strong | L | done |
| [T-105](T-105-club-page.md) | Club page | T-005 | strong | L | done |
| [T-106](T-106-payment-core.md) | Payments with the fake provider | T-004 | strong | L | done |
| [T-107](T-107-booking-frontend.md) | Booking, payment and cancellation screens | T-005 | strong | L | done |
| [T-108](T-108-player-e2e.md) | Complete journey of a player | T-101, T-102, T-104, T-105, T-106, T-107, T-110, T-111 | strong | M | done |
| [T-109](T-109-deployment.md) | Deployment | T-004 | standard | M | done |
| [T-110](T-110-booking-limits.md) | Limits on bookings | T-104, T-107, T-109, T-112 | strong | S | done |
| [T-111](T-111-back-and-leaving-the-payment.md) | Going back, and leaving the payment | T-102, T-105, T-107, T-110, T-112 | strong | M | done |
| [T-112](T-112-review-fixes.md) | Fixes of the review, and the link of a booking | T-002, T-104, T-106 | strong | M | done |
| [T-113](T-113-closed-demo.md) | Demo behind a password | T-109 | strong | S | done |
| [T-114](T-114-simulator-remembers.md) | The simulator remembers its orders | T-106, T-111 | strong | S | done |

## Phase 2. A club can work with it

| Task | Title | Depends on | Model | Size | Status |
|---|---|---|---|---|---|
| [T-201](T-201-mercado-pago.md) | Mercado Pago | T-108 | strong | M | in progress |
| [T-202](T-202-notifications.md) | Emails and reminders | T-108 | standard | M | in progress |
| [T-203](T-203-club-operations-backend.md) | Agenda and manual bookings | T-108 | strong | M | in progress |
| [T-204](T-204-admin-agenda.md) | Agenda and bookings screens | T-108 | strong | L | in progress |
| [T-205](T-205-admin-settings.md) | Settings screens | T-108 | standard | M | in progress |
| [T-206](T-206-realtime.md) | Real-time availability | T-203, T-204 | strong | M | todo |
| [T-207](T-207-series.md) | Recurring bookings | T-203 | standard | M | todo |
| [T-208](T-208-club-e2e.md) | Complete journey of a club | T-201, T-202, T-205, T-206, T-207 | strong | M | todo |

## Phase 3. What makes it stand out

| Task | Title | Depends on | Model | Size | Status |
|---|---|---|---|---|---|
| [T-301](T-301-benefits-backend.md) | Benefits for players: backend | T-208 | standard | M | todo |
| [T-302](T-302-benefits-frontend.md) | Benefits for players: screens | T-208 | standard | M | todo |
| [T-303](T-303-stats.md) | Statistics | T-208 | standard | M | todo |
| [T-304](T-304-demo.md) | Public demo | T-113, T-208 | standard | M | todo |
| [T-305](T-305-hardening.md) | Hardening and observability | T-109, T-208 | strong | M | todo |

## Phase 4. Ready to show

| Task | Title | Depends on | Model | Size | Status |
|---|---|---|---|---|---|
| [T-401](T-401-frontend-audit.md) | Accessibility, speed and texts | T-301, T-302, T-303, T-304, T-305 | strong | M | todo |
| [T-402](T-402-load-tests.md) | Load tests | T-301, T-302, T-303, T-304, T-305 | strong | S | todo |
| [T-403](T-403-presentation.md) | README and case study | T-401, T-402 | strong | S | todo |
