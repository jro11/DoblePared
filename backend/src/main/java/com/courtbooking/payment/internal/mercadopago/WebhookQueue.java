package com.courtbooking.payment.internal.mercadopago;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Conditional;
import org.springframework.stereotype.Component;

/**
 * Processes notifications after they were answered. It is bounded, and it never makes the
 * notification fail: every one is already stored, so what does not fit here is processed by the
 * reconciliation job, as what a stopped process leaves behind.
 */
@Component
@Conditional(MercadoPagoCondition.class)
class WebhookQueue {

    private static final Logger log = LoggerFactory.getLogger(WebhookQueue.class);

    private final ThreadPoolExecutor executor;

    @Autowired
    WebhookQueue() {
        this(4, 100);
    }

    WebhookQueue(int threads, int capacity) {
        this.executor = new ThreadPoolExecutor(threads, threads, 60, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(capacity),
                Thread.ofPlatform().name("mercadopago-webhook-", 1).factory(),
                (task, full) -> log.warn("Too many notifications at once: one is left for the reconciliation"));
        executor.allowCoreThreadTimeOut(true);
    }

    void submit(Runnable task) {
        executor.execute(task);
    }

    @PreDestroy
    void close() {
        executor.shutdown();
        try {
            if (!executor.awaitTermination(5, TimeUnit.SECONDS)) {
                executor.shutdownNow();
            }
        } catch (InterruptedException interrupted) {
            executor.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }
}
