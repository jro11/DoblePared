# T-108. Complete journey of a player

| | |
|---|---|
| Phase | 1 |
| Specs | [03](../specs/03-availability-and-booking.md), [07](../specs/07-player-web.md) |
| Depends on | T-101, T-102, T-104, T-105, T-106, T-107, T-110, T-111 |
| Unblocks | T-201, T-202, T-203, T-204, T-205 |
| Model | strong |
| Size | M |
| Branch | `feature/T-108-player-e2e` |

## Owns

You may create and edit only these paths:

- `e2e/tests/player/**`
- `e2e/tests/clubs.spec.ts`, only to remove the exception for the `404` of `/auth/session`, which T-101 implements
- `backend/src/test/java/com/courtbooking/journey/**`

## Do

1. Playwright, without mocks: guest books, pays, gets confirmed, cancels and is refunded.
2. Rejected payment, hold that expires, two browsers fighting for a slot, going back from checkout without paying, and cancelling before paying.
3. Fix the small mismatches between modules through the orchestrator, who assigns them to their owner.

The owner decided on 2026-12-26 to finish the phase that day, so this task starts beside T-111. First what does not depend on it: point 1, the hold that expires, the two browsers, and AC-07-01 and AC-07-05. Then, on top of the branch of T-111: the rejected payment, going back from the checkout and cancelling before paying.

## Acceptance criteria

Each one has a test with its id in the name.

- **AC-07-01** On a 360 × 740 screen, a guest books with the fake payment from the club link, using at most 6 taps besides typing.
- **AC-07-05** Two people pay for the same slot: the second sees a clear message and other hours.

## Verify

Run it and paste the result in the pull request.

- [ ] The suite passes 5 times in a row in CI, without automatic retries.
- [ ] The *Definition of done* in `AGENTS.md`
