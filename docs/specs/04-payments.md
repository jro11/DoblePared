# Spec 04. Payments and refunds

**Goal.** Every payment ends in a confirmed booking or a refund, even with repeated, late, lost or false notifications.

## Port

```java
public interface PaymentGateway {
    CheckoutSession createCheckout(CheckoutRequest request);      // order id and URL
    ProviderOrder getOrder(ClubId club, String providerOrderId);  // state, amount, currency, external reference
    Optional<ProviderOrder> findOrder(ClubId club, String externalReference, Instant createdAt); // when we do not have the order id
    ProviderRefund refund(RefundRequest request);                 // full refund, idempotent
}
```

Every call carries the club. Today all clubs resolve to the same credentials through `PaymentCredentials.forClub(clubId)`; per-club accounts will change only that class.

## Adapters

**Fake.** For development, tests and the demo. The checkout URL is `/dev/checkout/{orderId}`, a page of our own that says clearly it is a simulation, with "Pagar" and "Simular tarjeta rechazada". It follows exactly the same path as a real notification from "process the order" on. It can be told to fail, delay or repeat, for tests.

Like a real provider, it does not forget its orders when the application restarts. It has no table of its own: an order that is not in memory is rebuilt from the `payment` with that `provider_order_id` and the provider `FAKE`, with its amount, currency, checkout URL and reference. What the payment says decides the state of the order:

| Payment | Order |
|---|---|
| `CREATED`, `EXPIRED` | Open: it can still be paid, also late |
| `PAID` | Paid, whatever its refund says |
| `FAILED`, `REFUNDED`, `CHARGED_BACK` | The same |

**Mercado Pago.** Checkout Pro on the **Orders API**. Most examples on the internet, and most AI models, use the older *preferences* API (`/checkout/preferences`). Do not use it.

- Create: `POST /v1/orders` with `X-Idempotency-Key` = `payment.id`.

  | Field | Value |
  |---|---|
  | `type` / `processing_mode` | `online` / `manual` |
  | `external_reference` | `payment.id` (letters, numbers and hyphens, up to 64) |
  | `total_amount` | Text with two decimals, `"9600.00"`. Equal to the sum of the items |
  | `items` | One: title "Seña Cancha 1, 10/01 19:30", quantity 1, `unit_price` as text |
  | `payer.email` | The player's. Required for Checkout Pro |
  | `expiration_time` | What is left of the hold, as an ISO 8601 duration: `PT10M` |
  | `config.online` | `success_url`, `failure_url`, `pending_url` → `/reserva/{reference}/estado`; `auto_return: all` |
  | `config.payment_method.not_allowed_types` | Cash and ATM. They are paid days later and a hold lasts minutes |

- The answer brings `id` and `checkout_url`. Read the state with `GET /v1/orders/{id}`. Refund in full with `POST /v1/orders/{id}/refund`, **the body `{}`**, and `X-Idempotency-Key` = `refund.id`.
- Repeating a create key gives `409 idempotency_key_already_used`. Treat it as "it may exist": look the order up with `findOrder` before giving up.
- Find an order without its id: `GET /v1/orders?external_reference={payment.id}&begin_date=…&end_date=…`. Both dates are required, in RFC 3339, and at most 30 days apart: use one day before and after `payment.created_at`.
- Timeouts: 3 s to connect, 10 s to read. One retry, only for network errors, with the same key.
- A small `RestClient`, not the official SDK: `sdk-java` 3.7.0 covers these fields, but it brings six libraries for four calls.

**Seen in the sandbox, because the documentation does not say it** (T-201, January 2027):
1. The minimum `expiration_time`: none when creating, from `PT1S` on. The order is cancelled 2.5 to 3 minutes after its time, not at it.
2. The types of cash and ATM: the account lists `ticket` and no `atm`; `["ticket", "atm"]` is accepted.
3. Whether an expired order sends a notification: **still open**.
4. Whether a payment can still be approved after the order expired: **still open**. Until it is known, we accept it as a late payment.
5. The search by external reference does not return `checkout_url`. The order has to be read by id afterwards.

## Webhook

`POST /api/v1/webhooks/mercado-pago`, event "Order (Mercado Pago)".

1. Check `x-signature` (`ts=…,v1=…`): HMAC-SHA256 with the webhook secret over `id:{data.id from the query};request-id:{x-request-id};ts:{ts};`. Use the SDK's validator if available. Not valid: 401 and nothing is stored.
2. Store the event for auditing, answer 200 quickly and process it. Mercado Pago waits 22 seconds and then retries for days.
3. **Do not trust the body.** Take only the order id and ask for the order.
4. An unknown order: answer 200 and log it.

## Processing an order

One method, `PaymentProcessor.process(providerOrderId)`, used by the webhook, the reconciliation job and the return page. It asks the provider first, outside the transaction, and then locks the payment row.

| Order in Mercado Pago | Payment | Event |
|---|---|---|
| `created`, `action_required`, `processing` | stays `CREATED` | |
| `processed` / `accredited`, or `processed` / `partially_refunded` | `PAID` | `PaymentApproved` |
| `failed`, any other `canceled` | `FAILED` | `PaymentRejected` |
| `expired`, or `canceled` with `status_detail: expired` (how the sandbox ends an order that ran out of time) | `EXPIRED` | `PaymentRejected` |
| `refunded` | `REFUNDED` | See *Refund made from the provider's panel* |
| `charged_back` | `CHARGED_BACK` | Email to the owners |
| Anything else | No change | Warning in the log |

Before accepting `PAID`, check that external reference, currency and amount match ours. If the amount does not, refund it with `AMOUNT_MISMATCH` and log an error. A paid order that arrives without its amount, currency or reference is an answer that cannot be read: nothing changes, the notification is not marked as processed and it is asked again.

Correctness comes from the state of the payment under a lock, not from remembering which notifications arrived.

## Reconciliation

Notifications get lost. Every minute, ask about `CREATED` payments older than 2 minutes, with growing intervals (2, 5, 15, 60 min) and up to 24 hours. After that, `EXPIRED`. A payment without `provider_order_id` (the process died before saving it) is looked up with `findOrder`.

The webhook answers 200 before processing, so the provider does not send again what we failed to process. A stored notification without `processed_at` is processed again at the same intervals, for 24 hours after it arrived. This is what saves money that arrives when the payment is already `EXPIRED` or `FAILED`. After that, an error in the log with the id of the payment.

When the player returns from checkout, the page asks for the booking every 2 seconds for up to 60 seconds. If the payment is still open, `getBooking` triggers one check at most every 5 seconds, so the confirmation does not depend on the webhook.

## Refunds

1. The refund row is created in the same transaction as the reason for it.
2. A job sends it: attempts after 0, 1, 5, 30 minutes, 2 and 12 hours. Then ask for the order: if the money went back, the refund succeeded; if it is still there, `FAILED`, an email to the club's owners and a visible notice in the panel. If the provider cannot say, keep trying every 12 hours: a refund wrongly marked `FAILED` is paid twice.
3. "Already refunded" from the provider counts as success. An accepted request does not: the refund succeeded when the order says `refunded` and none of its refunds is unfinished. Otherwise it stays `PENDING` and the next attempt, with the same key, asks again.
4. A payment has one refund at most (unique in the database).
5. Only a `PAID` payment is refunded. After a chargeback, a pending refund is closed without sending it.

### Refund made from the provider's panel

The club can return a deposit from the panel of Mercado Pago, without us. We learn it when the order of a `PAID` payment says `refunded` and we had not asked for it. Then, in one transaction:

1. The refund is recorded as `SUCCEEDED`, with its amount, its date and the reason `PROVIDER_PANEL`. So the booking shows it, and nobody refunds it again.
2. It publishes `RefundedFromProviderPanel(UUID refundId, UUID bookingId, long amountCents)`, in the package `payment`, **instead of** `RefundSucceeded`. With it, the owners of the club (`club-attention`) and the player (`refund-succeeded`) are told, spec 05. Only one of the two events exists for a refund: both would use the same dedupe key and the player could get the wrong text.
3. **The booking stays as it is** and keeps its slot. Whoever returned the money decides whether the match is played; to free the court, the club cancels the booking.

Returning only a part of the deposit from the panel changes nothing here: the payment is still `PAID`. If the booking is cancelled later, our full refund returns the rest.

## Acceptance criteria

- **AC-04-01** Given the same valid notification 5 times, also in parallel, then one confirmation and one email.
- **AC-04-02** Given an invalid signature, then 401 and no change.
- **AC-04-03** Given a body that says "processed" and an order that is `created` at the provider, then the booking is not confirmed.
- **AC-04-04** Given the notification never arrives, then the job confirms the booking.
- **AC-04-05** Given an approved payment of a different amount, then it is refunded and the booking is not confirmed.
- **AC-04-06** Given the provider fails twice when refunding, then the third attempt succeeds with the same idempotency key.
- **AC-04-07** Given notifications in the wrong order (`processed`, then `created`), then the payment stays `PAID`.
- **AC-04-08** Given `prod` with the fake provider and the demo disabled, then the application does not start.
- **AC-04-09** Card data, tokens and secrets never appear in logs. A test checks the masking.
- **AC-04-10** The same contract test suite passes for the fake adapter and for Mercado Pago against WireMock.
- **AC-04-11** Given a paid booking whose deposit is returned from the provider's panel, then the refund is recorded once with the reason `PROVIDER_PANEL`, the owners of the club and the player are told once, and the booking stays `CONFIRMED`, also with repeated notifications. If it is cancelled later, no second refund is sent.
- **AC-04-12** Given an open payment and a fake that lost its memory, when the player approves it, then the booking is `CONFIRMED`; when they reject it, the slot is free again; and when the hold had expired, it follows the rules of a late payment.
- **AC-04-13** Given a booking paid before the fake lost its memory, when it is cancelled in time, then the refund is `SUCCEEDED` and the payment `REFUNDED`. A refund that was already `PENDING` with failed attempts finishes on its next attempt.
- **AC-04-14** Given a finished order and a fake that lost its memory, then the opposite outcome is a `CONFLICT` and changes nothing, and an order already refunded is not refunded again. An order that no payment has is still `NOT_FOUND`.
