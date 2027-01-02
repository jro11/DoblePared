package com.courtbooking.payment.internal.mercadopago;

import com.courtbooking.payment.internal.CheckoutRequest;
import com.courtbooking.payment.internal.CheckoutSession;
import com.courtbooking.payment.internal.ClubId;
import com.courtbooking.payment.internal.OrderNotFoundException;
import com.courtbooking.payment.internal.OrderStatus;
import com.courtbooking.payment.internal.PaymentCredentials;
import com.courtbooking.payment.internal.PaymentGateway;
import com.courtbooking.payment.internal.PaymentGatewayException;
import com.courtbooking.payment.internal.ProviderOrder;
import com.courtbooking.payment.internal.ProviderRefund;
import com.courtbooking.payment.internal.RefundRequest;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.HttpMethod;
import org.springframework.stereotype.Component;

/**
 * Checkout Pro on the Orders API of Mercado Pago (spec 04). The older preferences API is not used.
 */
@Component
@Conditional(MercadoPagoCondition.class)
class MercadoPagoGateway implements PaymentGateway {

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(3);
    private static final Duration READ_TIMEOUT = Duration.ofSeconds(10);
    /** Cash and ATM are paid days later, and a hold lasts minutes. */
    private static final List<String> NOT_ALLOWED_TYPES = List.of("ticket", "atm");
    private static final Pattern WEB_ADDRESS = Pattern.compile("(?i)https?://[^/\\s]+(/\\S*)?");
    /** A refund in any other state, known or not, may still move money or not. */
    private static final Set<String> FINISHED_REFUNDS = Set.of("processed", "failed");
    /** The search asks for both ends, at most 30 days apart. */
    private static final Duration SEARCH_WINDOW = Duration.ofDays(1);

    private final Function<ClubId, String> accessTokens;
    private final MercadoPagoApi api;
    private final String appUrl;

    @Autowired
    MercadoPagoGateway(PaymentCredentials credentials,
            @Value("${app.payments.mercadopago.base-url:https://api.mercadopago.com}") String apiUrl,
            @Value("${app.base-url}") String appUrl) {
        this(club -> credentials.forClub(club).accessToken(), apiUrl, appUrl);
    }

    MercadoPagoGateway(Function<ClubId, String> accessTokens, String apiUrl, String appUrl) {
        this(accessTokens, apiUrl, appUrl, CONNECT_TIMEOUT, READ_TIMEOUT);
    }

    MercadoPagoGateway(Function<ClubId, String> accessTokens, String apiUrl, String appUrl,
            Duration connectTimeout, Duration readTimeout) {
        this.accessTokens = accessTokens;
        this.api = new MercadoPagoApi(withoutTrailingSlash(webAddress(apiUrl)), connectTimeout, readTimeout);
        this.appUrl = withoutTrailingSlash(appUrl);
    }

    @Override
    public CheckoutSession createCheckout(CheckoutRequest request) {
        String amount = decimal(request.amountCents());
        String back = appUrl + "/reserva/" + request.bookingReference() + "/estado";
        CreateOrder order = new CreateOrder("online", "manual", request.paymentId().toString(), amount,
                List.of(new CreateOrder.Item(request.title(), 1, amount)),
                new CreateOrder.Payer(request.payerEmail()),
                Duration.ofSeconds(request.expiresIn().toSeconds()).toString(),
                new CreateOrder.Config(new CreateOrder.Online(back, back, back, "all"),
                        new CreateOrder.PaymentMethod(NOT_ALLOWED_TYPES)));
        OrderAnswer answer = api.call("create the order", HttpMethod.POST, token(request.club()),
                request.paymentId().toString(), order, "/v1/orders").read(OrderAnswer.class);
        if (isBlank(answer.id()) || isBlank(answer.checkoutUrl())) {
            throw new PaymentGatewayException("Mercado Pago created an order without an id or a checkout URL");
        }
        return new CheckoutSession(answer.id(), answer.checkoutUrl());
    }

    @Override
    public ProviderOrder getOrder(ClubId club, String providerOrderId) {
        MercadoPagoApi.Answer answer = api.call("read the order", HttpMethod.GET, token(club), null, null,
                "/v1/orders/{id}", providerOrderId);
        if (answer.status() == 404) {
            throw new OrderNotFoundException(providerOrderId);
        }
        ProviderOrder order = order(answer.read(OrderAnswer.class));
        if (order.status() == OrderStatus.PAID) {
            requireWhatIsCompared(order);
        }
        return order;
    }

    @Override
    public Optional<ProviderOrder> findOrder(ClubId club, String externalReference, Instant createdAt) {
        Instant created = createdAt.truncatedTo(ChronoUnit.SECONDS);
        OrderAnswer.Page page = api.call("search the order", HttpMethod.GET, token(club), null, null,
                        "/v1/orders?external_reference={reference}&begin_date={begin}&end_date={end}",
                        externalReference, created.minus(SEARCH_WINDOW), created.plus(SEARCH_WINDOW))
                .read(OrderAnswer.Page.class);
        return Objects.requireNonNullElse(page.data(), List.<OrderAnswer>of()).stream()
                .filter(order -> externalReference.equals(order.externalReference()))
                .findFirst()
                .map(MercadoPagoGateway::order);
    }

    /**
     * An accepted request is not money returned: the refund is done when the order says so, in the
     * answer or, if that one does not, asked again.
     */
    @Override
    public ProviderRefund refund(RefundRequest request) {
        // A full refund is asked with an empty object.
        MercadoPagoApi.Answer answer = api.call("refund the order", HttpMethod.POST, token(request.club()),
                request.refundId().toString(), Map.of(), "/v1/orders/{id}/refund", request.providerOrderId());
        if (!(answer.successful() && showsTheMoneyBack(answer)) && !isRefunded(request)) {
            if (!answer.successful()) {
                throw answer.refusal();
            }
            throw new PaymentGatewayException("Mercado Pago accepted the refund but the order does not show "
                    + "the money back yet");
        }
        return new ProviderRefund(request.providerOrderId());
    }

    private static boolean showsTheMoneyBack(MercadoPagoApi.Answer answer) {
        try {
            return order(answer.read(OrderAnswer.class)).status() == OrderStatus.REFUNDED;
        } catch (PaymentGatewayException unreadable) {
            return false;
        }
    }

    /** "Already refunded" counts as success; the order says it better than any error code. */
    private boolean isRefunded(RefundRequest request) {
        try {
            return getOrder(request.club(), request.providerOrderId()).status() == OrderStatus.REFUNDED;
        } catch (PaymentGatewayException unknown) {
            return false;
        }
    }

    /**
     * A paid order is compared with our payment before it is accepted. Without what is compared the
     * answer cannot be read, and it is asked again; taking a missing amount for zero would lose or
     * return the money of someone who paid well (spec 04).
     */
    private static void requireWhatIsCompared(ProviderOrder order) {
        String missing = order.amountCents() <= 0 ? "total_paid_amount"
                : order.currency().isBlank() ? "currency"
                : order.externalReference().isBlank() ? "external_reference"
                : null;
        if (missing != null) {
            throw new PaymentGatewayException("Mercado Pago answered a paid order without its " + missing);
        }
    }

    private String token(ClubId club) {
        return accessTokens.apply(club).strip();
    }

    private static ProviderOrder order(OrderAnswer answer) {
        if (isBlank(answer.id())) {
            throw new PaymentGatewayException("Mercado Pago answered an order without an id");
        }
        String state = Objects.requireNonNullElse(answer.status(), "");
        String detail = Objects.requireNonNullElse(answer.statusDetail(), "");
        OrderStatus status = switch (state) {
            case "created", "action_required", "processing" -> OrderStatus.PENDING;
            case "processed" -> switch (detail) {
                // With a part returned, the rest is still paid.
                case "accredited", "partially_refunded" -> OrderStatus.PAID;
                case "refunded" -> OrderStatus.REFUNDED;
                default -> OrderStatus.UNKNOWN;
            };
            case "failed" -> OrderStatus.FAILED;
            // The sandbox cancels an order that ran out of time, and says why in the detail.
            case "canceled" -> detail.equals("expired") ? OrderStatus.EXPIRED : OrderStatus.FAILED;
            case "expired" -> OrderStatus.EXPIRED;
            case "refunded" -> OrderStatus.REFUNDED;
            case "charged_back" -> OrderStatus.CHARGED_BACK;
            default -> OrderStatus.UNKNOWN;
        };
        String words = detail.isEmpty() ? state : state + "/" + detail;
        // While a refund is not finished, nobody can say where the money is.
        if ((status == OrderStatus.PAID || status == OrderStatus.REFUNDED) && hasUnfinishedRefund(answer)) {
            status = OrderStatus.UNKNOWN;
            words += ", refund not finished";
        }
        // Of a paid order, what matters is what was paid.
        String amount = status == OrderStatus.PAID ? answer.totalPaidAmount() : answer.totalAmount();
        return new ProviderOrder(answer.id(), status, words,
                cents(amount), Objects.requireNonNullElse(answer.currency(), ""),
                Objects.requireNonNullElse(answer.externalReference(), ""), answer.checkoutUrl());
    }

    private static boolean hasUnfinishedRefund(OrderAnswer answer) {
        OrderAnswer.Transactions transactions = answer.transactions();
        return transactions != null && transactions.refunds() != null && transactions.refunds().stream()
                .map(OrderAnswer.Refund::status)
                .anyMatch(refund -> refund == null || !FINISHED_REFUNDS.contains(refund));
    }

    private static String decimal(long cents) {
        return BigDecimal.valueOf(cents, 2).toPlainString();
    }

    private static long cents(@Nullable String decimal) {
        if (isBlank(decimal)) {
            return 0;
        }
        try {
            return new BigDecimal(decimal).movePointRight(2).longValueExact();
        } catch (ArithmeticException | NumberFormatException invalid) {
            throw new PaymentGatewayException("Mercado Pago answered an amount that cannot be read");
        }
    }

    private static boolean isBlank(@Nullable String value) {
        return value == null || value.isBlank();
    }

    private static String webAddress(String url) {
        if (!WEB_ADDRESS.matcher(url).matches()) {
            throw new IllegalStateException("app.payments.mercadopago.base-url must be a web address that "
                    + "starts with https://");
        }
        return url;
    }

    private static String withoutTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
