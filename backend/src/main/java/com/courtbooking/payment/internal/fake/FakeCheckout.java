package com.courtbooking.payment.internal.fake;

import com.courtbooking.payment.internal.OrderStatus;
import com.courtbooking.payment.internal.PaymentNotifications;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * What the fake provider does when the payer finishes: it changes its order and sends
 * the notification, which follows the same path as a real one. Tests make it lose,
 * repeat or delay notifications.
 */
@Component
@ConditionalOnProperty(name = "app.payments.provider", havingValue = "fake")
public class FakeCheckout {

    private static final Logger log = LoggerFactory.getLogger(FakeCheckout.class);

    private final FakeGateway gateway;
    private final PaymentNotifications notifications;
    private final JsonMapper json;

    private final List<Notification> held = new ArrayList<>();
    private int copies = 1;
    private boolean holding;

    FakeCheckout(FakeGateway gateway, PaymentNotifications notifications, JsonMapper json) {
        this.gateway = gateway;
        this.notifications = notifications;
        this.json = json;
    }

    public enum Resolution { RESOLVED, NOT_FOUND, CONFLICT }

    /** Resolves an order; repeating the same outcome succeeds, an opposite or other final state conflicts. */
    public Resolution resolve(String orderId, boolean approved) {
        OrderStatus desired = approved ? OrderStatus.PAID : OrderStatus.FAILED;
        Optional<OrderStatus> actual = gateway.resolve(orderId, approved);
        if (actual.isEmpty()) {
            return Resolution.NOT_FOUND;
        }
        if (actual.get() != desired) {
            return Resolution.CONFLICT;
        }
        send(orderId, actual.get());
        return Resolution.RESOLVED;
    }

    /** How many times each notification arrives; 0 means it is lost. */
    public synchronized void sendCopies(int times) {
        copies = times;
    }

    /** Keeps the notifications until {@link #release()}. */
    public synchronized void hold() {
        holding = true;
    }

    public void release() {
        List<Notification> pending;
        synchronized (this) {
            holding = false;
            pending = List.copyOf(held);
            held.clear();
        }
        pending.forEach(this::deliver);
    }

    public synchronized void reset() {
        held.clear();
        copies = 1;
        holding = false;
    }

    private void send(String orderId, OrderStatus status) {
        String word = status.name().toLowerCase(Locale.ROOT);
        String action = "order." + word;
        Notification notification = new Notification(orderId, action, json.writeValueAsString(
                Map.of("type", "order", "action", action, "data", Map.of("id", orderId, "status", word))));
        int times;
        synchronized (this) {
            if (holding) {
                held.add(notification);
                return;
            }
            times = copies;
        }
        for (int copy = 0; copy < times; copy++) {
            deliver(notification);
        }
    }

    private void deliver(Notification notification) {
        try {
            notifications.receive(notification.orderId(), notification.action(), notification.body());
        } catch (RuntimeException failure) {
            // The payer is done whatever happens here; the jobs process it again.
            log.warn("The notification of order {} could not be processed", notification.orderId(), failure);
        }
    }

    private record Notification(String orderId, String action, String body) {
    }
}
