package com.courtbooking.payment.internal.mercadopago;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.any;
import static com.github.tomakehurst.wiremock.client.WireMock.anyUrl;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.extension.ResponseDefinitionTransformerV2;
import com.github.tomakehurst.wiremock.http.Request;
import com.github.tomakehurst.wiremock.http.ResponseDefinition;
import com.github.tomakehurst.wiremock.stubbing.ServeEvent;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * A WireMock server that keeps the orders it created and answers with {@link SandboxAnswers}. The
 * tests play the payer and the club.
 *
 * <p><strong>Seen in the sandbox:</strong> creating, creating again with the same key, searching,
 * an order that ran out of time, an unknown order, and refusing to refund an unpaid one.
 *
 * <p><strong>Seen by nobody yet</strong>, so taken from the documentation or supposed: a paid or
 * rejected order, a successful refund, one that is still in process, a refund from the panel, whole
 * or in part, and the refund of what is left after it.
 */
class StubbedSandbox implements ResponseDefinitionTransformerV2, AutoCloseable {

    private static final Pattern ONE_ORDER = Pattern.compile("/v1/orders/([^/]+?)(/refund)?");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final WireMockServer server = new WireMockServer(options().dynamicPort().extensions(this));
    private final Map<String, Order> orders = new HashMap<>();
    private final Map<String, String> orderIdsByKey = new HashMap<>();
    private final Set<String> omitted = new HashSet<>();
    private boolean down;
    private boolean refundsStayInProcess;
    private boolean refundsAreRefused;

    StubbedSandbox() {
        server.start();
        server.stubFor(any(anyUrl()).willReturn(aResponse()));
    }

    String url() {
        return server.baseUrl();
    }

    WireMockServer server() {
        return server;
    }

    synchronized void payerPays(String orderId) {
        finish(orderId, "processed", "accredited");
    }

    synchronized void payerIsRejected(String orderId) {
        finish(orderId, "failed", "rejected_by_issuer");
    }

    /** The club returns a part of the deposit from the panel. */
    synchronized void returnPartFromThePanel(String orderId) {
        finish(orderId, "processed", "partially_refunded");
    }

    /** A refund is accepted and the order says refunded, but the money has not moved yet. */
    synchronized void refundsStayInProcess() {
        refundsStayInProcess = true;
    }

    /** What was in process ends well, and so does what comes after. */
    synchronized void refundsFinish() {
        refundsStayInProcess = false;
        orders.replaceAll((id, order) -> "processing".equals(order.refund) ? order.withRefund("processed") : order);
    }

    synchronized void refundsAreRefused() {
        refundsAreRefused = true;
    }

    /** Every order is answered without this field. */
    synchronized void omit(String field) {
        omitted.add(field);
    }

    synchronized void orderExpires(String orderId) {
        finish(orderId, "canceled", "expired");
    }

    /** What the panel of Mercado Pago does. */
    synchronized void refundFromThePanel(String orderId) {
        finish(orderId, "refunded", "refunded");
    }

    /** Every call fails until the next {@link #reset()}. */
    synchronized void goDown() {
        down = true;
    }

    synchronized void reset() {
        down = false;
        refundsStayInProcess = false;
        refundsAreRefused = false;
        omitted.clear();
        orders.clear();
        orderIdsByKey.clear();
        server.resetRequests();
    }

    @Override
    public void close() {
        server.stop();
    }

    @Override
    public String getName() {
        return "stubbed-sandbox";
    }

    @Override
    public synchronized ResponseDefinition transform(ServeEvent event) {
        Request request = event.getRequest();
        URI uri = URI.create(request.getUrl());
        String method = request.getMethod().getName();
        if (down) {
            return answer(500, "{}");
        }
        if (uri.getPath().equals("/v1/orders")) {
            return method.equals("POST") ? create(request) : search(uri);
        }
        Matcher one = ONE_ORDER.matcher(uri.getPath());
        if (!one.matches() || !orders.containsKey(one.group(1))) {
            return answer(404, SandboxAnswers.ORDER_NOT_FOUND);
        }
        Order order = orders.get(one.group(1));
        if (one.group(2) == null) {
            return answer(200, shown(order));
        }
        if (refundsAreRefused || !order.status.equals("processed")) {
            return answer(409, SandboxAnswers.CANNOT_REFUND.replace("{{status}}", order.status));
        }
        finish(order.id, "refunded", "refunded");
        orders.put(order.id, orders.get(order.id).withRefund(refundsStayInProcess ? "processing" : "processed"));
        return answer(201, shown(orders.get(order.id)));
    }

    private String shown(Order order) {
        ObjectNode shown = (ObjectNode) JSON.readTree(order.json());
        if (order.refund != null) {
            shown.putObject("transactions").putArray("refunds").addObject().put("status", order.refund);
        }
        omitted.forEach(shown::remove);
        return shown.toString();
    }

    private ResponseDefinition create(Request request) {
        String key = request.getHeader("X-Idempotency-Key");
        String body = request.getBodyAsString();
        if (orderIdsByKey.containsKey(key)) {
            Order first = orders.get(orderIdsByKey.get(key));
            return first.request.equals(body)
                    ? answer(201, first.json())
                    : answer(409, SandboxAnswers.KEY_ALREADY_USED);
        }
        JsonNode sent = JSON.readTree(body);
        String id = "ORDTST01STUB" + (orders.size() + 1);
        Order order = new Order(id, sent.path("external_reference").asString(""),
                sent.path("total_amount").asString(""), "created", "created", body, null);
        orders.put(id, order);
        orderIdsByKey.put(key, id);
        return answer(201, order.json());
    }

    private ResponseDefinition search(URI uri) {
        Map<String, String> query = new HashMap<>();
        for (String pair : uri.getRawQuery().split("&")) {
            String[] part = pair.split("=", 2);
            query.put(part[0], URLDecoder.decode(part[1], StandardCharsets.UTF_8));
        }
        return orders.values().stream()
                .filter(order -> order.reference.equals(query.get("external_reference")))
                .findFirst()
                .map(order -> answer(200, order.fill(SandboxAnswers.FOUND)))
                .orElseGet(() -> answer(200, SandboxAnswers.FOUND_NOTHING));
    }

    private void finish(String orderId, String status, String detail) {
        Order order = orders.get(orderId);
        orders.put(orderId,
                new Order(order.id, order.reference, order.amount, status, detail, order.request, order.refund));
    }

    private static ResponseDefinition answer(int status, String body) {
        return aResponse().withStatus(status).withHeader("Content-Type", "application/json").withBody(body).build();
    }

    private record Order(String id, String reference, String amount, String status, String detail, String request,
            String refund) {

        Order withRefund(String newRefund) {
            return new Order(id, reference, amount, status, detail, request, newRefund);
        }

        String json() {
            return fill(switch (status) {
                case "created" -> SandboxAnswers.CREATED;
                case "canceled" -> SandboxAnswers.EXPIRED;
                default -> SandboxAnswers.FINISHED;
            });
        }

        String fill(String template) {
            return template.replace("{{id}}", id)
                    .replace("{{reference}}", reference)
                    .replace("{{amount}}", amount)
                    .replace("{{paid}}", status.equals("failed") ? "0.00" : amount)
                    .replace("{{status}}", status)
                    .replace("{{detail}}", detail);
        }
    }
}
