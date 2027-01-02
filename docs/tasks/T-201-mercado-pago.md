# T-201. Mercado Pago

| | |
|---|---|
| Phase | 2 |
| Specs | [04](../specs/04-payments.md) |
| Depends on | T-108 |
| Unblocks | T-208 |
| Model | strong |
| Size | M |
| Branch | `feature/T-201-mercado-pago` |

## Owns

You may create and edit only these paths:

- `backend/src/main/java/com/courtbooking/payment/internal/mercadopago/**`
- `backend/src/test/java/com/courtbooking/payment/internal/mercadopago/**`
- `backend/src/main/java/com/courtbooking/payment/**` and its tests, `docs/contracts/schema.sql` and one new migration, only for the refund made from the provider's panel

## Do

1. Adapter on the Orders API and signed webhook, exactly as in the spec.
2. Tests with WireMock from real answers of the sandbox, without personal data.
3. Confirm in the sandbox the 5 open questions of spec 04 and write the answers in the PR. The orchestrator updates the spec.
4. The refund made from the provider's panel (spec 04). It publishes `RefundedFromProviderPanel`, which T-202 turns into the two emails. T-202 creates that record; if it is not in `develop` yet, create it exactly as in the spec.

## Acceptance criteria

Each one has a test with its id in the name.

- **AC-04-02** Given an invalid signature, then 401 and no change.
- **AC-04-09** Card data, tokens and secrets never appear in logs. A test checks the masking.
- **AC-04-11** Given a paid booking whose deposit is returned from the provider's panel, then the refund is recorded once with the reason `PROVIDER_PANEL`, the owners of the club and the player are told once, and the booking stays `CONFIRMED`, also with repeated notifications. If it is cancelled later, no second refund is sent.
- **AC-04-10** The same contract test suite passes for the fake adapter and for Mercado Pago against WireMock.

## Verify

Run it and paste the result in the pull request.

- [ ] `cd backend && ./mvnw verify`
- [ ] A complete payment in the sandbox with a test card: approved, rejected and refunded. Screenshots in the PR.
- [ ] The *Definition of done* in `AGENTS.md`

## Notes

- Needs test credentials from `docs/human-checklist.md`. The webhook needs a public URL: use a tunnel. The demo is behind a password until T-304 and Mercado Pago cannot reach it.
- If you find yourself writing `/checkout/preferences`, stop: it is the old API.
