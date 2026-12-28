package com.courtbooking.payment.internal.fake;

import com.courtbooking.payment.internal.CheckoutRequest;
import com.courtbooking.payment.internal.CheckoutSession;
import com.courtbooking.payment.internal.ClubId;
import com.courtbooking.payment.internal.FakeOrderLookup;
import com.courtbooking.payment.internal.OrderNotFoundException;
import com.courtbooking.payment.internal.OrderStatus;
import com.courtbooking.payment.internal.PaymentGateway;
import com.courtbooking.payment.internal.PaymentGatewayException;
import com.courtbooking.payment.internal.ProviderOrder;
import com.courtbooking.payment.internal.ProviderRefund;
import com.courtbooking.payment.internal.RefundRequest;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * A payment provider for development, tests and the demo. Orders are kept in memory
 * and, when absent after a restart, rebuilt from {@code payment} outside the lock of
 * the fake so an order already in memory always wins (spec 04).
 *
 * <p>Tests tell it to fail ({@link #failNext}), to do what was asked and lose the
 * answer ({@link #loseNextAnswer}) or to take its time ({@link #beforeCall},
 * {@link #afterCall}). It refuses to be called inside a database transaction, so
 * every test also checks that rule.
 */
@Component
@ConditionalOnProperty(name = "app.payments.provider", havingValue = "fake")
public class FakeGateway implements PaymentGateway {

    public enum Operation { CREATE, GET, FIND, REFUND }

    private final FakeOrderLookup storedOrders;
    private final Map<String, ProviderOrder> orders = new HashMap<>();
    private final Map<String, String> orderIdsByReference = new HashMap<>();
    private final Map<Operation, Integer> failures = new EnumMap<>(Operation.class);
    private final Map<Operation, Integer> lostAnswers = new EnumMap<>(Operation.class);
    private final Map<Operation, Runnable> before = new EnumMap<>(Operation.class);
    private final Map<Operation, Runnable> after = new EnumMap<>(Operation.class);
    private final Map<Operation, Integer> calls = new EnumMap<>(Operation.class);
    private final Map<String, Integer> refunds = new HashMap<>();
    private final List<UUID> refundKeys = new ArrayList<>();

    public FakeGateway() {
        this(FakeOrderLookup.NONE);
    }

    @Autowired
    public FakeGateway(FakeOrderLookup storedOrders) {
        this.storedOrders = Objects.requireNonNull(storedOrders);
    }

    @Override
    public CheckoutSession createCheckout(CheckoutRequest request) {
        String reference = request.paymentId().toString();
        return call(
                Operation.CREATE,
                () -> {
                    ProviderOrder existing = findInMemoryByReference(reference);
                    return existing == null ? null : sessionOf(existing, request);
                },
                () -> loadByReference(reference),
                loaded -> {
                    ProviderOrder current = findInMemoryByReference(reference);
                    if (current == null) {
                        if (loaded.isPresent()) {
                            current = rememberIfAbsent(loaded.get());
                        } else {
                            String orderId = "fake-" + UUID.randomUUID();
                            String url = checkoutUrl(orderId, request.bookingReference());
                            current = new ProviderOrder(orderId, OrderStatus.PENDING, "pending",
                                    request.amountCents(), request.currency(), reference, url);
                            orders.put(orderId, current);
                            orderIdsByReference.put(reference, orderId);
                        }
                    }
                    return sessionOf(current, request);
                });
    }

    @Override
    public ProviderOrder getOrder(ClubId club, String providerOrderId) {
        return call(
                Operation.GET,
                () -> orders.get(providerOrderId),
                () -> loadByOrderId(providerOrderId),
                loaded -> requireOrRemember(providerOrderId, loaded));
    }

    @Override
    public Optional<ProviderOrder> findOrder(ClubId club, String externalReference, Instant createdAt) {
        return call(
                Operation.FIND,
                () -> {
                    ProviderOrder existing = findInMemoryByReference(externalReference);
                    return existing == null ? null : Optional.of(existing);
                },
                () -> loadByReference(externalReference),
                loaded -> {
                    ProviderOrder current = findInMemoryByReference(externalReference);
                    if (current != null) {
                        return Optional.of(current);
                    }
                    return loaded.map(this::rememberIfAbsent);
                });
    }

    @Override
    public ProviderRefund refund(RefundRequest request) {
        synchronized (this) {
            refundKeys.add(request.refundId());
        }
        String orderId = request.providerOrderId();
        return call(
                Operation.REFUND,
                () -> {
                    ProviderOrder existing = orders.get(orderId);
                    return existing == null ? null : applyRefund(existing);
                },
                () -> loadByOrderId(orderId),
                loaded -> applyRefund(requireOrRemember(orderId, loaded)));
    }

    /** The payer finishes the checkout. Empty when there is no such order; a finished one does not change. */
    public Optional<OrderStatus> resolve(String orderId, boolean approved) {
        synchronized (this) {
            ProviderOrder existing = orders.get(orderId);
            if (existing != null) {
                return Optional.of(finish(existing, approved));
            }
        }
        Optional<ProviderOrder> loaded = loadByOrderId(orderId);
        synchronized (this) {
            ProviderOrder current = orders.get(orderId);
            if (current == null) {
                if (loaded.isEmpty()) {
                    return Optional.empty();
                }
                current = rememberIfAbsent(loaded.get());
            }
            return Optional.of(finish(current, approved));
        }
    }

    public void change(String orderId, OrderStatus status) {
        replace(orderId, order -> withStatus(order, status));
    }

    /** The order says it was paid with another amount or currency than what was asked. */
    public void changeAmount(String orderId, long amountCents, String currency) {
        replace(orderId, order -> new ProviderOrder(order.id(), order.status(), order.providerStatus(), amountCents,
                currency, order.externalReference(), order.checkoutUrl()));
    }

    public void changeReference(String orderId, String externalReference) {
        replace(orderId, order -> new ProviderOrder(order.id(), order.status(), order.providerStatus(),
                order.amountCents(), order.currency(), externalReference, order.checkoutUrl()));
    }

    /** The next calls fail before anything is done. */
    public synchronized void failNext(Operation operation, int times) {
        failures.put(operation, times);
    }

    /** The next calls do what was asked and then fail, as when the answer is lost on the way. */
    public synchronized void loseNextAnswer(Operation operation) {
        lostAnswers.merge(operation, 1, Integer::sum);
    }

    /** Runs before every call of the operation, outside the lock of the fake. */
    public synchronized void beforeCall(Operation operation, Runnable action) {
        before.put(operation, action);
    }

    /** Runs after the provider did its work and before it answers. */
    public synchronized void afterCall(Operation operation, Runnable action) {
        after.put(operation, action);
    }

    public synchronized int calls(Operation operation) {
        return calls.getOrDefault(operation, 0);
    }

    /** How many times money went back for the order. */
    public synchronized int timesRefunded(String orderId) {
        return refunds.getOrDefault(orderId, 0);
    }

    /** The idempotency key of every refund request, in order. */
    public synchronized List<UUID> refundKeys() {
        return List.copyOf(refundKeys);
    }

    public synchronized void reset() {
        orders.clear();
        orderIdsByReference.clear();
        failures.clear();
        lostAnswers.clear();
        before.clear();
        after.clear();
        calls.clear();
        refunds.clear();
        refundKeys.clear();
    }

    private <T> T call(
            Operation operation,
            Supplier<@Nullable T> fromMemory,
            Supplier<Optional<ProviderOrder>> load,
            Function<Optional<ProviderOrder>, T> afterLoad) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("The provider was called inside a database transaction: " + operation);
        }
        hook(before, operation);
        T answer;
        synchronized (this) {
            calls.merge(operation, 1, Integer::sum);
            if (consume(failures, operation)) {
                throw new PaymentGatewayException("Fake failure of " + operation);
            }
            answer = fromMemory.get();
        }
        if (answer == null) {
            Optional<ProviderOrder> loaded = load.get();
            synchronized (this) {
                answer = afterLoad.apply(loaded);
            }
        }
        hook(after, operation);
        synchronized (this) {
            if (consume(lostAnswers, operation)) {
                throw new PaymentGatewayException("Fake lost answer of " + operation);
            }
        }
        return answer;
    }

    private Optional<ProviderOrder> loadByOrderId(String orderId) {
        try {
            return storedOrders.findFakeOrder(orderId);
        } catch (RuntimeException failure) {
            throw new PaymentGatewayException("Could not load fake order " + orderId, failure);
        }
    }

    private Optional<ProviderOrder> loadByReference(String externalReference) {
        try {
            return storedOrders.findFakeOrderByReference(externalReference);
        } catch (RuntimeException failure) {
            throw new PaymentGatewayException("Could not load fake order for reference " + externalReference, failure);
        }
    }

    /** Caller holds {@code this}. */
    private @Nullable ProviderOrder findInMemoryByReference(String externalReference) {
        String orderId = orderIdsByReference.get(externalReference);
        return orderId == null ? null : orders.get(orderId);
    }

    /** Caller holds {@code this}. Keeps whatever is already in memory. */
    private ProviderOrder rememberIfAbsent(ProviderOrder loaded) {
        ProviderOrder existing = orders.get(loaded.id());
        if (existing != null) {
            orderIdsByReference.putIfAbsent(existing.externalReference(), existing.id());
            return existing;
        }
        String existingId = orderIdsByReference.get(loaded.externalReference());
        if (existingId != null) {
            ProviderOrder byReference = orders.get(existingId);
            if (byReference != null) {
                return byReference;
            }
        }
        orders.put(loaded.id(), loaded);
        orderIdsByReference.put(loaded.externalReference(), loaded.id());
        return loaded;
    }

    /** Caller holds {@code this}. */
    private ProviderOrder requireOrRemember(String orderId, Optional<ProviderOrder> loaded) {
        ProviderOrder current = orders.get(orderId);
        if (current != null) {
            return current;
        }
        if (loaded.isEmpty()) {
            throw new OrderNotFoundException(orderId);
        }
        return rememberIfAbsent(loaded.get());
    }

    /** Caller holds {@code this}. */
    private OrderStatus finish(ProviderOrder order, boolean approved) {
        if (order.status() == OrderStatus.PENDING) {
            OrderStatus next = approved ? OrderStatus.PAID : OrderStatus.FAILED;
            orders.put(order.id(), withStatus(order, next));
            return next;
        }
        return order.status();
    }

    /** Caller holds {@code this}. */
    private ProviderRefund applyRefund(ProviderOrder order) {
        if (order.status() != OrderStatus.REFUNDED) {
            if (order.status() != OrderStatus.PAID) {
                throw new PaymentGatewayException("The order is not paid: " + order.providerStatus());
            }
            orders.put(order.id(), withStatus(order, OrderStatus.REFUNDED));
            refunds.merge(order.id(), 1, Integer::sum);
        }
        return new ProviderRefund(order.id());
    }

    private void replace(String orderId, UnaryOperator<ProviderOrder> change) {
        synchronized (this) {
            ProviderOrder existing = orders.get(orderId);
            if (existing != null) {
                orders.put(orderId, change.apply(existing));
                return;
            }
        }
        Optional<ProviderOrder> loaded = loadByOrderId(orderId);
        synchronized (this) {
            ProviderOrder current = requireOrRemember(orderId, loaded);
            orders.put(current.id(), change.apply(current));
        }
    }

    private void hook(Map<Operation, Runnable> hooks, Operation operation) {
        Runnable action;
        synchronized (this) {
            action = hooks.get(operation);
        }
        if (action != null) {
            action.run();
        }
    }

    private static boolean consume(Map<Operation, Integer> pending, Operation operation) {
        int left = pending.getOrDefault(operation, 0);
        if (left > 0) {
            pending.put(operation, left - 1);
        }
        return left > 0;
    }

    private static ProviderOrder withStatus(ProviderOrder order, OrderStatus status) {
        return new ProviderOrder(order.id(), status, status.name().toLowerCase(Locale.ROOT),
                order.amountCents(), order.currency(), order.externalReference(), order.checkoutUrl());
    }

    private static String checkoutUrl(String orderId, String bookingReference) {
        return "/dev/checkout/" + orderId + "?reference="
                + URLEncoder.encode(bookingReference, StandardCharsets.UTF_8);
    }

    private static CheckoutSession sessionOf(ProviderOrder order, CheckoutRequest request) {
        String url = order.checkoutUrl() != null
                ? order.checkoutUrl()
                : checkoutUrl(order.id(), request.bookingReference());
        return new CheckoutSession(order.id(), url);
    }
}
