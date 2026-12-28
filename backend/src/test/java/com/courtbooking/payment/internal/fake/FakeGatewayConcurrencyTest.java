package com.courtbooking.payment.internal.fake;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.courtbooking.payment.internal.CheckoutRequest;
import com.courtbooking.payment.internal.CheckoutSession;
import com.courtbooking.payment.internal.ClubId;
import com.courtbooking.payment.internal.FakeOrderLookup;
import com.courtbooking.payment.internal.OrderNotFoundException;
import com.courtbooking.payment.internal.OrderStatus;
import com.courtbooking.payment.internal.PaymentGatewayException;
import com.courtbooking.payment.internal.ProviderOrder;
import com.courtbooking.payment.internal.ProviderRefund;
import com.courtbooking.payment.internal.RefundRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

/**
 * Concurrency, locking and database-error guarantees of {@link FakeGateway} (T-114, point 3).
 */
class FakeGatewayConcurrencyTest {

    private static final ClubId CLUB = new ClubId(UUID.randomUUID());
    private static final long AMOUNT = 720_000;
    private static final Instant NOW = Instant.parse("2027-01-08T15:00:00Z");

    @Test
    void databaseLookupNeverHoldsTheLockOfTheFake() throws Exception {
        UUID paymentId = UUID.randomUUID();
        ProviderOrder persisted = persisted("fake-db-1", OrderStatus.PENDING, paymentId);
        List<String> operations = List.of("getOrder", "resolve", "refund", "findOrder", "createCheckout");

        for (String op : operations) {
            CountDownLatch entered = new CountDownLatch(1);
            CountDownLatch release = new CountDownLatch(1);
            AtomicBoolean heldLock = new AtomicBoolean(false);
            AtomicReference<FakeGateway> ref = new AtomicReference<>();

            FakeOrderLookup slowLookup = new FakeOrderLookup() {
                @Override
                public Optional<ProviderOrder> findFakeOrder(String providerOrderId) {
                    heldLock.set(Thread.holdsLock(ref.get()));
                    entered.countDown();
                    await(release);
                    ProviderOrder order = op.equals("refund")
                            ? persisted("fake-db-1", OrderStatus.PAID, paymentId)
                            : persisted;
                    return Optional.of(order);
                }

                @Override
                public Optional<ProviderOrder> findFakeOrderByReference(String externalReference) {
                    if (!externalReference.equals(paymentId.toString())) {
                        return Optional.empty();
                    }
                    heldLock.set(Thread.holdsLock(ref.get()));
                    entered.countDown();
                    await(release);
                    return Optional.of(persisted);
                }
            };
            FakeGateway gateway = new FakeGateway(slowLookup);
            ref.set(gateway);

            // Seed an unrelated order already in memory.
            CheckoutSession unrelated = gateway.createCheckout(new CheckoutRequest(
                    CLUB, UUID.randomUUID(), AMOUNT, "ARS", "Seña", "ana@example.com",
                    Duration.ofMinutes(10), "K7M2QX9P"));

            try (ExecutorService pool = Executors.newSingleThreadExecutor()) {
                Future<?> pending = pool.submit(() -> switch (op) {
                    case "getOrder" -> gateway.getOrder(CLUB, "fake-db-1");
                    case "resolve" -> gateway.resolve("fake-db-1", true);
                    case "refund" -> gateway.refund(new RefundRequest(CLUB, "fake-db-1", UUID.randomUUID(), AMOUNT));
                    case "findOrder" -> gateway.findOrder(CLUB, paymentId.toString(), NOW);
                    case "createCheckout" -> gateway.createCheckout(new CheckoutRequest(
                            CLUB, paymentId, AMOUNT, "ARS", "Seña", "ana@example.com",
                            Duration.ofMinutes(10), "K7M2QX9P"));
                    default -> throw new AssertionError(op);
                });

                assertThat(entered.await(10, TimeUnit.SECONDS)).as("entered lookup for %s", op).isTrue();
                // While the first thread waits on the database, in-memory operations do not block.
                assertThat(gateway.getOrder(CLUB, unrelated.providerOrderId()).status()).isEqualTo(OrderStatus.PENDING);
                assertThat(gateway.resolve(unrelated.providerOrderId(), true)).contains(OrderStatus.PAID);

                release.countDown();
                pending.get(10, TimeUnit.SECONDS);
            }
            assertThat(heldLock.get()).as("lock held during %s lookup", op).isFalse();
        }
    }

    @RepeatedTest(20)
    void parallelApproveAndRejectOnRebuiltOrderKeepOneWinner() throws Exception {
        UUID paymentId = UUID.randomUUID();
        CyclicBarrier bothRead = new CyclicBarrier(2);
        FakeGateway gateway = new FakeGateway(byOrderId(id -> {
            await(bothRead);
            return Optional.of(persisted(id, OrderStatus.PENDING, paymentId));
        }));

        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<Optional<OrderStatus>> approve = pool.submit(() -> gateway.resolve("fake-race-1", true));
            Future<Optional<OrderStatus>> reject = pool.submit(() -> gateway.resolve("fake-race-1", false));

            Optional<OrderStatus> first = approve.get(10, TimeUnit.SECONDS);
            Optional<OrderStatus> second = reject.get(10, TimeUnit.SECONDS);

            assertThat(first).isPresent();
            assertThat(second).isEqualTo(first);
            assertThat(first.get()).isIn(OrderStatus.PAID, OrderStatus.FAILED);
            assertThat(gateway.getOrder(CLUB, "fake-race-1").status()).isEqualTo(first.get());
        }
    }

    @RepeatedTest(20)
    void staleDatabaseReadNeverUndoesAResolvedPayment() throws Exception {
        UUID paymentId = UUID.randomUUID();
        CountDownLatch readerEntered = new CountDownLatch(1);
        CountDownLatch paymentResolved = new CountDownLatch(1);
        FakeGateway gateway = new FakeGateway(byOrderId(id -> {
            if (Thread.currentThread().getName().equals("stale-reader")) {
                readerEntered.countDown();
                await(paymentResolved);
            }
            return Optional.of(persisted(id, OrderStatus.PENDING, paymentId));
        }));

        AtomicReference<ProviderOrder> readerResult = new AtomicReference<>();
        AtomicReference<Throwable> readerError = new AtomicReference<>();
        Thread reader = Thread.ofPlatform().name("stale-reader").start(() -> {
            try {
                readerResult.set(gateway.getOrder(CLUB, "fake-stale-1"));
            } catch (Throwable error) {
                readerError.set(error);
            }
        });

        assertThat(readerEntered.await(10, TimeUnit.SECONDS)).isTrue();
        assertThat(gateway.resolve("fake-stale-1", true)).contains(OrderStatus.PAID);
        paymentResolved.countDown();
        reader.join(Duration.ofSeconds(10));

        assertThat(readerError.get()).isNull();
        assertThat(readerResult.get().status()).isEqualTo(OrderStatus.PAID);
        assertThat(gateway.getOrder(CLUB, "fake-stale-1").status()).isEqualTo(OrderStatus.PAID);
    }

    @RepeatedTest(20)
    void parallelRefundsOnRebuiltPaidOrderRefundExactlyOnce() throws Exception {
        UUID paymentId = UUID.randomUUID();
        CyclicBarrier bothRead = new CyclicBarrier(2);
        FakeGateway gateway = new FakeGateway(byOrderId(id -> {
            await(bothRead);
            return Optional.of(persisted(id, OrderStatus.PAID, paymentId));
        }));

        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<ProviderRefund> first = pool.submit(() ->
                    gateway.refund(new RefundRequest(CLUB, "fake-ref-1", UUID.randomUUID(), AMOUNT)));
            Future<ProviderRefund> second = pool.submit(() ->
                    gateway.refund(new RefundRequest(CLUB, "fake-ref-1", UUID.randomUUID(), AMOUNT)));

            assertThat(first.get(10, TimeUnit.SECONDS).providerOrderId()).isEqualTo("fake-ref-1");
            assertThat(second.get(10, TimeUnit.SECONDS).providerOrderId()).isEqualTo("fake-ref-1");
            assertThat(gateway.getOrder(CLUB, "fake-ref-1").status()).isEqualTo(OrderStatus.REFUNDED);
            assertThat(gateway.timesRefunded("fake-ref-1")).isEqualTo(1);
        }
    }

    @RepeatedTest(20)
    void staleDatabaseReadNeverUndoesARefund() throws Exception {
        UUID paymentId = UUID.randomUUID();
        CountDownLatch readerEntered = new CountDownLatch(1);
        CountDownLatch refunded = new CountDownLatch(1);
        FakeGateway gateway = new FakeGateway(byOrderId(id -> {
            if (Thread.currentThread().getName().equals("stale-refund-reader")) {
                readerEntered.countDown();
                await(refunded);
            }
            return Optional.of(persisted(id, OrderStatus.PAID, paymentId));
        }));

        AtomicReference<ProviderOrder> readerResult = new AtomicReference<>();
        AtomicReference<Throwable> readerError = new AtomicReference<>();
        Thread reader = Thread.ofPlatform().name("stale-refund-reader").start(() -> {
            try {
                readerResult.set(gateway.getOrder(CLUB, "fake-stale-ref"));
            } catch (Throwable error) {
                readerError.set(error);
            }
        });

        assertThat(readerEntered.await(10, TimeUnit.SECONDS)).isTrue();
        gateway.refund(new RefundRequest(CLUB, "fake-stale-ref", UUID.randomUUID(), AMOUNT));
        refunded.countDown();
        reader.join(Duration.ofSeconds(10));

        assertThat(readerError.get()).isNull();
        assertThat(readerResult.get().status()).isEqualTo(OrderStatus.REFUNDED);
        assertThat(gateway.getOrder(CLUB, "fake-stale-ref").status()).isEqualTo(OrderStatus.REFUNDED);
        assertThat(gateway.timesRefunded("fake-stale-ref")).isEqualTo(1);
    }

    @RepeatedTest(20)
    void parallelCreateCheckoutForSamePaymentReturnsOneOrder() throws Exception {
        UUID existingPayment = UUID.randomUUID();
        CyclicBarrier existingBarrier = new CyclicBarrier(2);
        FakeGateway existingGateway = new FakeGateway(byReference(ref -> {
            await(existingBarrier);
            return Optional.of(persisted("fake-persisted", OrderStatus.PENDING, existingPayment));
        }));
        CheckoutRequest existingRequest = new CheckoutRequest(
                CLUB, existingPayment, AMOUNT, "ARS", "Seña", "ana@example.com",
                Duration.ofMinutes(10), "K7M2QX9P");

        UUID brandNewPayment = UUID.randomUUID();
        CyclicBarrier newBarrier = new CyclicBarrier(2);
        FakeGateway newGateway = new FakeGateway(byReference(ref -> {
            await(newBarrier);
            return Optional.empty();
        }));
        CheckoutRequest newRequest = new CheckoutRequest(
                CLUB, brandNewPayment, AMOUNT, "ARS", "Seña", "ana@example.com",
                Duration.ofMinutes(10), "K7M2QX9P");

        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<CheckoutSession> e1 = pool.submit(() -> existingGateway.createCheckout(existingRequest));
            Future<CheckoutSession> e2 = pool.submit(() -> existingGateway.createCheckout(existingRequest));
            assertThat(e1.get(10, TimeUnit.SECONDS).providerOrderId()).isEqualTo("fake-persisted");
            assertThat(e2.get(10, TimeUnit.SECONDS).providerOrderId()).isEqualTo("fake-persisted");

            Future<CheckoutSession> n1 = pool.submit(() -> newGateway.createCheckout(newRequest));
            Future<CheckoutSession> n2 = pool.submit(() -> newGateway.createCheckout(newRequest));
            CheckoutSession first = n1.get(10, TimeUnit.SECONDS);
            CheckoutSession second = n2.get(10, TimeUnit.SECONDS);
            assertThat(second).isEqualTo(first);
        }
    }

    @Test
    void databaseReadFailureIsPaymentGatewayExceptionAndNeverNotFound() {
        FakeOrderLookup failing = new FakeOrderLookup() {
            @Override
            public Optional<ProviderOrder> findFakeOrder(String providerOrderId) {
                throw new DataAccessResourceFailureException("connection refused");
            }

            @Override
            public Optional<ProviderOrder> findFakeOrderByReference(String externalReference) {
                throw new DataAccessResourceFailureException("connection refused");
            }
        };
        FakeGateway gateway = new FakeGateway(failing);
        FakeCheckout checkout = new FakeCheckout(gateway, null, null);
        UUID paymentId = UUID.randomUUID();

        assertDbFailure(() -> gateway.getOrder(CLUB, "fake-1"));
        assertDbFailure(() -> gateway.findOrder(CLUB, paymentId.toString(), NOW));
        assertDbFailure(() -> gateway.refund(new RefundRequest(CLUB, "fake-1", UUID.randomUUID(), AMOUNT)));
        assertDbFailure(() -> gateway.createCheckout(new CheckoutRequest(
                CLUB, paymentId, AMOUNT, "ARS", "Seña", "ana@example.com",
                Duration.ofMinutes(10), "K7M2QX9P")));
        assertDbFailure(() -> gateway.resolve("fake-1", true));
        assertDbFailure(() -> checkout.resolve("fake-1", true));
    }

    private static void assertDbFailure(Supplier<?> action) {
        assertThatThrownBy(action::get)
                .isInstanceOf(PaymentGatewayException.class)
                .isNotInstanceOf(OrderNotFoundException.class)
                .hasCauseInstanceOf(DataAccessResourceFailureException.class);
    }

    private static ProviderOrder persisted(String orderId, OrderStatus status, UUID paymentId) {
        return new ProviderOrder(orderId, status, status.name().toLowerCase(), AMOUNT, "ARS",
                paymentId.toString(), "/dev/checkout/" + orderId + "?reference=K7M2QX9P");
    }

    private static FakeOrderLookup byOrderId(java.util.function.Function<String, Optional<ProviderOrder>> finder) {
        return new FakeOrderLookup() {
            @Override
            public Optional<ProviderOrder> findFakeOrder(String providerOrderId) {
                return finder.apply(providerOrderId);
            }

            @Override
            public Optional<ProviderOrder> findFakeOrderByReference(String externalReference) {
                return Optional.empty();
            }
        };
    }

    private static FakeOrderLookup byReference(java.util.function.Function<String, Optional<ProviderOrder>> finder) {
        return new FakeOrderLookup() {
            @Override
            public Optional<ProviderOrder> findFakeOrder(String providerOrderId) {
                return Optional.empty();
            }

            @Override
            public Optional<ProviderOrder> findFakeOrderByReference(String externalReference) {
                return finder.apply(externalReference);
            }
        };
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(10, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new AssertionError(exception);
        }
    }

    private static void await(CyclicBarrier barrier) {
        try {
            barrier.await(10, TimeUnit.SECONDS);
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }
}
