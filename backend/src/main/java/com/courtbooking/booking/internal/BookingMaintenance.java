package com.courtbooking.booking.internal;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * What time alone does to bookings. Each batch is one transaction and claims its rows with
 * {@code FOR NO KEY UPDATE SKIP LOCKED}, so two runs never wait for each other.
 */
@Service
public class BookingMaintenance {

    private static final int BATCH = 100;

    /** How long the club has to mark a booking before it counts as completed (spec 06). */
    private static final Duration COMPLETE_AFTER = Duration.ofHours(1);

    private final BookingStore store;
    private final BookingLifecycle lifecycle;
    private final Clock clock;
    private final TransactionTemplate transaction;

    BookingMaintenance(BookingStore store, BookingLifecycle lifecycle, Clock clock,
            PlatformTransactionManager transactionManager) {
        this.store = store;
        this.lifecycle = lifecycle;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    public void expireRunOutHolds() {
        inBatches(() -> store.claimRunOutHolds(BATCH), lifecycle::expire);
    }

    public void completeEndedBookings() {
        inBatches(() -> store.claimConfirmedEndedBefore(clock.instant().minus(COMPLETE_AFTER), BATCH),
                lifecycle::complete);
    }

    private void inBatches(Supplier<List<BookingRow>> claim, Consumer<BookingRow> change) {
        Integer claimed;
        do {
            claimed = transaction.execute(status -> {
                List<BookingRow> rows = claim.get();
                rows.forEach(change);
                return rows.size();
            });
        } while (claimed == BATCH);
    }
}
