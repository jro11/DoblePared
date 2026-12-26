package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingReader;
import com.courtbooking.booking.BookingView;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.payment.RefundReason;
import com.courtbooking.shared.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@ExtendWith(OutputCaptureExtension.class)
class ManageBookingApiTest extends BookingScenario {

    private static final Instant SIX_PM = tomorrowAt("18:00");

    @Autowired
    private BookingReader reader;

    @Test
    void showsAPendingBookingWithItsCheckout() {
        Held held = hold(SIX_PM);

        Answer answer = view(held);

        assertThat(answer.status()).isEqualTo(200);
        assertThat(answer.<String>read("$.status")).isEqualTo("PENDING_PAYMENT");
        assertThat(answer.<String>read("$.club.slug")).isEqualTo(SLUG);
        assertThat(answer.<String>read("$.club.timezone")).isEqualTo("America/Argentina/Cordoba");
        assertThat(answer.<String>read("$.court.name")).isEqualTo("Cancha 1");
        assertThat(answer.<String>read("$.startsAt")).isEqualTo("2027-01-09T21:00:00Z");
        assertThat(answer.<String>read("$.checkoutUrl")).startsWith("/dev/checkout/");
        assertThat(answer.<String>read("$.holdExpiresAt")).isEqualTo("2027-01-08T15:10:00Z");
        assertThat(answer.<String>read("$.refundableUntil")).isEqualTo("2027-01-08T21:00:00Z");
        assertThat(answer.<Boolean>read("$.canCancel")).isFalse();
    }

    @Test
    void askingForAPendingBookingChecksItsPayment() {
        Held held = hold(SIX_PM);
        payments.onStaleCheck = this::approve;

        Answer answer = view(held);
        view(held);

        assertThat(answer.<String>read("$.status")).isEqualTo("CONFIRMED");
        assertThat(answer.<String>read("$.checkoutUrl")).isNull();
        assertThat(answer.<String>read("$.holdExpiresAt")).isNull();
        assertThat(answer.<Boolean>read("$.canCancel")).isTrue();
        // Once paid, there is nothing left to ask the provider.
        assertThat(payments.staleChecks).hasValue(1);
    }

    @Test
    void theBookingIsStillShownWhenTheProviderCannotBeAsked() {
        Held held = hold(SIX_PM);
        payments.onStaleCheck = bookingId -> {
            throw new ApiException(ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE);
        };

        assertThat(view(held).status()).isEqualTo(200);
    }

    @Test
    void theBookingIsStillShownWhenCheckingThePaymentBreaks() {
        Held held = hold(SIX_PM);
        payments.onStaleCheck = bookingId -> {
            throw new IllegalStateException("broken adapter");
        };

        assertThat(view(held).status()).isEqualTo(200);
    }

    @Test
    void theRegisteredOwnerNeedsNoToken() {
        UUID owner = data.user("player@example.com");
        UUID someoneElse = data.user("other@example.com");
        Answer created = send(bookingRequest(UUID.randomUUID(),
                body(court, SIX_PM, "Pablo", "player@example.com")).with(user(owner.toString())));
        String reference = created.read("$.reference");

        assertThat(send(get("/api/v1/bookings/{reference}", reference).with(user(owner.toString()))).status())
                .isEqualTo(200);
        assertThat(send(get("/api/v1/bookings/{reference}", reference).with(user(someoneElse.toString()))).status())
                .isEqualTo(404);
    }

    @Test
    void ac_03_11_theDepositComesBackUntilTheDeadline() {
        Held early = confirmed(at(TODAY.plusDays(2), "13:30"));
        Held onTime = confirmed(at(TODAY.plusDays(2), "18:00"));
        Held late = confirmed(at(TODAY.plusDays(2), "21:00"));

        clock.set(at(TODAY.plusDays(2), "13:30").minus(Duration.ofHours(25)));
        Answer twentyFiveHours = cancel(early);
        clock.set(at(TODAY.plusDays(2), "18:00").minus(Duration.ofHours(24)));
        Answer exactly = cancel(onTime);
        clock.set(at(TODAY.plusDays(2), "21:00").minus(Duration.ofHours(23)));
        Answer twentyThreeHours = cancel(late);

        assertThat(List.of(twentyFiveHours, exactly)).allSatisfy(answer -> {
            assertThat(answer.<String>read("$.status")).isEqualTo("CANCELLED");
            assertThat(answer.<String>read("$.cancelledBy")).isEqualTo("CUSTOMER");
            assertThat(answer.<Integer>read("$.refund.amountCents")).isEqualTo(720_000);
            assertThat(answer.<String>read("$.refund.status")).isEqualTo("PENDING");
        });
        assertThat(twentyThreeHours.<String>read("$.status")).isEqualTo("CANCELLED");
        assertThat(twentyThreeHours.<Object>read("$.refund")).isNull();
        assertThat(payments.refunds).containsExactly(
                new FakePayments.Refund(early.id(), RefundReason.CUSTOMER_CANCELLED),
                new FakePayments.Refund(onTime.id(), RefundReason.CUSTOMER_CANCELLED));
        assertThat(events.of(BookingCancelled.class)).extracting(BookingCancelled::refunded)
                .containsExactly(true, true, false);
    }

    @Test
    void cancellingAgainReturnsTheBookingAsItIs() {
        Held held = confirmed(at(TODAY.plusDays(3), "18:00"));
        Answer first = cancel(held);

        Answer second = cancel(held);

        assertThat(second).isEqualTo(first);
        assertThat(payments.refunds).hasSize(1);
        assertThat(events.of(BookingCancelled.class)).singleElement()
                .extracting(BookingCancelled::by).isEqualTo(CancelledBy.CUSTOMER);
    }

    @Test
    void onlyAConfirmedBookingThatHasNotStartedCanBeCancelled() {
        Held pending = hold(SIX_PM);
        Held rejected = hold(tomorrowAt("19:30"));
        reject(rejected.id());
        Held started = confirmed(at(TODAY, "18:00"));
        clock.set(at(TODAY, "18:00"));

        assertThat(List.of(cancel(pending), cancel(rejected), cancel(started))).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(409);
            assertThat(answer.code()).isEqualTo("CANCELLATION_NOT_ALLOWED");
        });
        assertThat(payments.refunds).isEmpty();
    }

    @Test
    void ac_03_12_aWrongTokenLooksLikeAReferenceThatDoesNotExist() {
        Held held = confirmed(SIX_PM);
        Held other = hold(tomorrowAt("19:30"));
        data.booking(club, court).block().between(tomorrowAt("09:00"), tomorrowAt("10:30")).insert();
        String block = jdbc.sql("SELECT reference FROM booking WHERE kind = 'BLOCK'").query(String.class).single();

        List<Answer> answers = List.of(
                view(new Held(held.id(), held.reference(), "wrong")),
                view(new Held(held.id(), held.reference(), other.token())),
                send(get("/api/v1/bookings/{reference}", held.reference())),
                view(new Held(held.id(), "ZZZZZZZZ", held.token())),
                view(new Held(held.id(), block, held.token())),
                cancel(new Held(held.id(), held.reference(), "wrong")),
                cancel(new Held(held.id(), "ZZZZZZZZ", held.token())));

        assertThat(answers).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(404);
            assertThat(answer.code()).isEqualTo("NOT_FOUND");
            assertThat(answer.body().replaceAll("\"(requestId|instance)\":\"[^\"]*\"", ""))
                    .isEqualTo(answers.getFirst().body().replaceAll("\"(requestId|instance)\":\"[^\"]*\"", ""));
        });
        assertThat(status(held.id())).isEqualTo("CONFIRMED");
    }

    @Test
    void ac_03_15_aReferenceAndEmailThatDoNotMatchSendNoEmail() {
        Held held = hold(SIX_PM);

        assertThat(resend(held.reference(), "someone@example.com").status()).isEqualTo(204);
        assertThat(resend("ZZZZZZZZ", "ana@example.com").status()).isEqualTo(204);
        assertThat(count("outbox_message")).isZero();
    }

    @Test
    void ac_03_15_aMatchingEmailGetsTheLinkAgain() {
        Held held = hold(SIX_PM);

        Answer first = resend(held.reference(), "ANA@example.com");
        Answer second = resend(held.reference(), "ana@example.com");

        assertThat(List.of(first, second)).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(204);
            assertThat(answer.body()).isEmpty();
        });
        // Two requests, two messages: the dedupe key is the one of the request.
        assertThat(jdbc.sql("""
                        SELECT type || '|' || recipient || '|' || locale || '|' || (payload->>'bookingId')
                        FROM outbox_message
                        """).query(String.class).list())
                .containsOnly("booking-link|ana@example.com|es|" + held.id()).hasSize(2);
    }

    @Test
    void readsABookingForOtherModules() {
        Held held = confirmed(SIX_PM);

        BookingView view = reader.get(held.id());

        assertThat(view.reference()).isEqualTo(held.reference());
        assertThat(view.customerEmail()).isEqualTo("ana@example.com");
        assertThat(view.locale()).isEqualTo(Locale.of("es"));
        assertThat(view.depositCents()).isEqualTo(DEPOSIT);
        assertThat(view.userId()).isEmpty();
        assertThat(view.refundableUntil()).isEqualTo(SIX_PM.minus(Duration.ofHours(24)));
        assertThat(reader.manageLink(held.id()))
                .isEqualTo("http://localhost:4200/reserva/" + held.reference() + "#" + held.token());
    }

    @Test
    void ac_03_16_aLongerDeadlineDoesNotMoveTheOneOfAnEarlierBooking() {
        Held held = confirmed(SIX_PM);
        Instant shown = SIX_PM.minus(Duration.ofHours(24));

        deadlineOfTheClub(48);

        assertThat(view(held).<String>read("$.refundableUntil")).isEqualTo(shown.toString());
        assertThat(reader.get(held.id()).refundableUntil()).isEqualTo(shown);
        // 30 hours before the start: in time for 24 hours, late for 48.
        assertThat(cancel(held).status()).isEqualTo(200);
        assertThat(payments.refunds)
                .containsExactly(new FakePayments.Refund(held.id(), RefundReason.CUSTOMER_CANCELLED));
    }

    @Test
    void ac_03_16_aShorterDeadlineDoesNotGiveARefundThatWasNotOffered() {
        Held held = confirmed(SIX_PM);

        deadlineOfTheClub(2);
        // 10 hours before the start.
        clock.advance(Duration.ofHours(20));

        assertThat(view(held).<String>read("$.refundableUntil"))
                .isEqualTo(SIX_PM.minus(Duration.ofHours(24)).toString());
        assertThat(cancel(held).status()).isEqualTo(200);
        assertThat(status(held.id())).isEqualTo("CANCELLED");
        assertThat(payments.refunds).isEmpty();
    }

    /** The club made it, so nobody was shown a moment: its rule of today applies. */
    @Test
    void ac_03_16_aBookingWithoutAStoredDeadlineFollowsTheRuleOfToday() {
        UUID manual = data.booking(club, court).between(SIX_PM, SIX_PM.plus(Duration.ofMinutes(90))).insert();

        deadlineOfTheClub(48);

        assertThat(reader.get(manual).refundableUntil()).isEqualTo(SIX_PM.minus(Duration.ofHours(48)));
    }

    @Test
    void ac_03_17_atMostThreeLinkEmailsPerBookingPerHourAndResetsAfterAnHour() {
        Held held = hold(SIX_PM);

        // Non-matching requests do not consume the booking's quota.
        for (int i = 0; i < 3; i++) {
            assertThat(resendFrom("198.51.100.1", held.reference(), "wrong@example.com").status()).isEqualTo(204);
        }
        assertThat(count("outbox_message")).isZero();

        for (int i = 0; i < 3; i++) {
            assertThat(resendFrom("198.51.100.1", held.reference(), "ana@example.com").status()).isEqualTo(204);
        }
        assertThat(count("outbox_message")).isEqualTo(3);

        // Fourth request within the hour still returns 204 and sends nothing.
        Answer fourth = resendFrom("198.51.100.2", held.reference(), "ana@example.com");
        assertThat(fourth.status()).isEqualTo(204);
        assertThat(fourth.body()).isEmpty();
        assertThat(count("outbox_message")).isEqualTo(3);

        // An hour later, the link is sent again.
        clock.advance(Duration.ofHours(1));
        assertThat(resendFrom("198.51.100.2", held.reference(), "ana@example.com").status()).isEqualTo(204);
        assertThat(count("outbox_message")).isEqualTo(4);
    }

    @Test
    void ac_03_17_atMostTwentyLinkRequestsPerIpPerHourIgnoringForwardedHeaders(CapturedOutput output) {
        Held held = hold(SIX_PM);
        String ip = "198.51.100.10";

        for (int i = 0; i < 20; i++) {
            String reference = i == 0 ? held.reference() : "ZZZZZZZZ";
            Answer answer = send(resendRequest(ip, reference, "ana@example.com")
                    .header("X-Forwarded-For", "203.0.113." + (i + 1))
                    .header("Forwarded", "for=203.0.113." + (i + 1)));
            assertThat(answer.status()).isEqualTo(204);
        }

        Answer limited = send(resendRequest(ip, held.reference(), "ana@example.com")
                .header("X-Forwarded-For", "203.0.113.99")
                .header("Forwarded", "for=203.0.113.99"));
        assertThat(limited.status()).isEqualTo(429);
        assertThat(limited.code()).isEqualTo("RATE_LIMITED");

        // Another IP can still ask and receives the link.
        assertThat(resendFrom("198.51.100.11", held.reference(), "ana@example.com").status()).isEqualTo(204);
        assertThat(count("outbox_message")).isEqualTo(2);

        // An hour later, the first IP can ask again.
        clock.advance(Duration.ofHours(1));
        assertThat(resendFrom(ip, held.reference(), "ana@example.com").status()).isEqualTo(204);

        // The IP is never logged.
        assertThat(output).doesNotContain(ip);
    }

    @Test
    void ac_03_17_linkLimitsHoldUnderParallelRequests() {
        Held held = hold(SIX_PM);

        List<Answer> perBooking = inParallel(10, index ->
                resendFrom("198.51.100." + (100 + index), held.reference(), "ana@example.com"));
        assertThat(perBooking).allSatisfy(answer -> assertThat(answer.status()).isEqualTo(204));
        assertThat(count("outbox_message")).isEqualTo(3);

        List<Answer> perIp = inParallel(30, index ->
                resendFrom("198.51.100.55", "ZZZZZZZZ", "nobody@example.com"));
        assertThat(perIp.stream().filter(answer -> answer.status() == 204).count()).isEqualTo(20);
        assertThat(perIp.stream().filter(answer -> answer.status() == 429
                && "RATE_LIMITED".equals(answer.code())).count()).isEqualTo(10);
    }

    @Test
    void ac_03_18_manageLinkExpiresThirtyDaysAfterTheMatchEnds() {
        UUID owner = data.user("player@example.com");
        UUID someoneElse = data.user("other@example.com");
        Answer created = send(bookingRequest(UUID.randomUUID(),
                body(court, SIX_PM, "Pablo", "player@example.com")).with(user(owner.toString())));
        assertThat(created.status()).isEqualTo(201);
        String reference = created.read("$.reference");
        String token = created.read("$.manageToken");
        UUID id = jdbc.sql("SELECT id FROM booking WHERE reference = :reference")
                .param("reference", reference).query(UUID.class).single();
        approve(id);
        Held held = new Held(id, reference, token);
        Instant endsAt = SIX_PM.plus(Duration.ofMinutes(90));

        // Exactly 30 days after the match ended: still valid.
        clock.set(endsAt.plus(Duration.ofDays(30)));
        assertThat(view(held).status()).isEqualTo(200);
        assertThat(resend(reference, "player@example.com").status()).isEqualTo(204);
        assertThat(count("outbox_message")).isEqualTo(1);

        // More than 30 days after the match ended: expired.
        clock.set(endsAt.plus(Duration.ofDays(30)).plusSeconds(1));
        Answer expiredGet = view(held);
        Answer wrongTokenGet = view(new Held(id, reference, "wrong"));
        Answer unknownRefGet = view(new Held(id, "ZZZZZZZZ", token));
        Answer expiredCancel = cancel(held);
        assertThat(List.of(expiredGet, wrongTokenGet, unknownRefGet, expiredCancel)).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(404);
            assertThat(answer.code()).isEqualTo("NOT_FOUND");
            assertThat(answer.body().replaceAll("\"(requestId|instance)\":\"[^\"]*\"", ""))
                    .isEqualTo(wrongTokenGet.body().replaceAll("\"(requestId|instance)\":\"[^\"]*\"", ""));
        });

        // Asking for the link answers 204 and sends nothing.
        assertThat(resend(reference, "player@example.com").status()).isEqualTo(204);
        assertThat(count("outbox_message")).isEqualTo(1);

        // The registered owner still sees the booking when logged in.
        assertThat(send(get("/api/v1/bookings/{reference}", reference).with(user(owner.toString()))).status())
                .isEqualTo(200);
        assertThat(send(get("/api/v1/bookings/{reference}", reference)
                .header("X-Manage-Token", token)
                .with(user(owner.toString()))).status())
                .isEqualTo(200);
        assertThat(send(get("/api/v1/bookings/{reference}", reference)
                .header("X-Manage-Token", token)
                .with(user(someoneElse.toString()))).status())
                .isEqualTo(404);
    }

    private void deadlineOfTheClub(int hours) {
        jdbc.sql("UPDATE club SET cancellation_deadline_hours = :hours").param("hours", hours).update();
    }

    private Answer resend(String reference, String email) {
        return send(withCsrf(post("/api/v1/booking-links"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reference\": \"%s\", \"email\": \"%s\"}".formatted(reference, email)));
    }

    private Answer resendFrom(String remoteAddr, String reference, String email) {
        return send(resendRequest(remoteAddr, reference, email));
    }

    private static MockHttpServletRequestBuilder resendRequest(String remoteAddr, String reference, String email) {
        return withCsrf(post("/api/v1/booking-links"))
                .with(req -> {
                    req.setRemoteAddr(remoteAddr);
                    return req;
                })
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reference\": \"%s\", \"email\": \"%s\"}".formatted(reference, email));
    }
}
