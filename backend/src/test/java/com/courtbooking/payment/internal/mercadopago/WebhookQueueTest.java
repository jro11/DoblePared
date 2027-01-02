package com.courtbooking.payment.internal.mercadopago;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.awaitility.Awaitility.await;
import static org.hamcrest.Matchers.equalTo;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class WebhookQueueTest {

    /** A burst does not fail the request: what does not fit waits for the reconciliation job. */
    @Test
    void whatDoesNotFitInTheQueueIsLeftAndNobodyFails() {
        CountDownLatch busy = new CountDownLatch(1);
        AtomicInteger done = new AtomicInteger();
        Runnable work = () -> {
            try {
                busy.await();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
            done.incrementAndGet();
        };
        WebhookQueue queue = new WebhookQueue(1, 1);
        try {
            assertThatCode(() -> {
                for (int task = 0; task < 5; task++) {
                    queue.submit(work);
                }
            }).doesNotThrowAnyException();
            busy.countDown();

            await().untilAtomic(done, equalTo(2));
        } finally {
            queue.close();
        }
        assertThat(done).hasValue(2);
    }
}
