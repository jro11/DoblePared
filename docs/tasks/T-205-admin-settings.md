# T-205. Settings screens

| | |
|---|---|
| Phase | 2 |
| Specs | [08](../specs/08-admin-web.md) |
| Depends on | T-108 |
| Unblocks | T-208 |
| Model | standard |
| Size | M |
| Branch | `feature/T-205-admin-settings` |

## Owns

You may create and edit only these paths:

- `frontend/src/app/features/admin/settings/**`
- `frontend/public/i18n/admin-settings/**`

## Do

1. Club and policy, courts, hours, prices with weekly preview, team.
2. The preview passes `docs/contracts/pricing-cases.json`.
3. Work against the mock API. `adminListBookings`, which the warning of a court needs, arrives with T-203; the rest of the settings has a real backend already, so test with it.

## Acceptance criteria

Each one has a test with its id in the name.

- **AC-08-05** The weekly preview gives the same prices as the backend for all the shared cases.
- **AC-08-06** Leaving a form with changes asks before losing them.

## Verify

Run it and paste the result in the pull request.

- [ ] `cd frontend && npm run check`
- [ ] Change a price and see it on the player's page.
- [ ] The *Definition of done* in `AGENTS.md`
