# T-207. Recurring bookings

| | |
|---|---|
| Phase | 2 |
| Specs | [06](../specs/06-club-operations.md), [08](../specs/08-admin-web.md) |
| Depends on | T-203 |
| Unblocks | T-208 |
| Model | standard |
| Size | M |
| Branch | `feature/T-207-series` |

## Owns

You may create and edit only these paths:

- `backend/src/main/java/com/courtbooking/booking/internal/series/**`
- `backend/src/test/java/com/courtbooking/booking/internal/series/**`
- The classes directly in `backend/src/main/java/com/courtbooking/booking/internal/` and their tests, with the same limits as in T-203
- `frontend/src/app/features/admin/series/**`
- `frontend/public/i18n/admin-series/**`

## Do

1. All `admin-series` operations and their screens.
2. Take the lock of the court once and create everything in one transaction.

## Acceptance criteria

Each one has a test with its id in the name.

- **AC-06-03** Given a 10-week series with 2 clashes, then by default nothing is created and both are listed; with `skipConflicts`, 8 are created.
- **AC-06-04** Given a series with past and future bookings, when cancelling it, then the past ones do not change.

## Verify

Run it and paste the result in the pull request.

- [ ] `cd backend && ./mvnw verify`
- [ ] `cd frontend && npm run check`
- [ ] The *Definition of done* in `AGENTS.md`
