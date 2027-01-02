package com.courtbooking.payment.internal.mercadopago;

import com.courtbooking.payment.internal.PaymentGatewayException;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.json.JsonMapper;

/**
 * The HTTP calls to Mercado Pago. One retry, only for network errors, with the same idempotency key
 * (spec 04).
 *
 * <p>No exception carries what was sent or what was answered: both may hold the token or personal
 * data, and exception messages are logged and stored. Bodies travel as bytes, so that a client
 * logging at debug level does not print them.
 */
class MercadoPagoApi {

    /** An error code of the provider, and nothing that could be a sentence or a value of ours. */
    private static final Pattern CODE = Pattern.compile("[a-z][a-z_]{0,63}");

    private static final JsonMapper JSON = JsonMapper.builder()
            .propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE)
            .build();

    private final RestClient client;
    private final String url;

    MercadoPagoApi(String url, Duration connectTimeout, Duration readTimeout) {
        // HTTP/1.1: nothing here needs more, and it does not try to upgrade a plain connection.
        HttpClient http = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(connectTimeout)
                .build();
        JdkClientHttpRequestFactory requests = new JdkClientHttpRequestFactory(http);
        requests.setReadTimeout(readTimeout);
        this.client = RestClient.builder().requestFactory(requests).build();
        this.url = url;
    }

    /**
     * @param what what is being done, for the message of a failure
     * @param key  the idempotency key, for the calls that change something
     */
    Answer call(String what, HttpMethod method, String token, @Nullable String key, @Nullable Object body,
            String path, Object... variables) {
        byte[] sent = body == null ? null : JSON.writeValueAsBytes(body);
        try {
            return send(what, method, token, key, sent, path, variables);
        } catch (ResourceAccessException lost) {
            try {
                return send(what, method, token, key, sent, path, variables);
            } catch (ResourceAccessException lostAgain) {
                throw new PaymentGatewayException("Mercado Pago did not answer: could not " + what, lostAgain);
            }
        }
    }

    private Answer send(String what, HttpMethod method, String token, @Nullable String key, byte @Nullable [] body,
            String path, Object[] variables) {
        try {
            RestClient.RequestBodySpec request = client.method(method)
                    .uri(url + path, variables)
                    .headers(headers -> {
                        headers.set(HttpHeaders.AUTHORIZATION, "Bearer " + token);
                        headers.set(HttpHeaders.ACCEPT, MediaType.APPLICATION_JSON_VALUE);
                        if (key != null) {
                            headers.set("X-Idempotency-Key", key);
                        }
                    });
            if (body != null) {
                request.contentType(MediaType.APPLICATION_JSON).body(body);
            }
            return request.exchange((ignored, response) ->
                    new Answer(what, response.getStatusCode().value(), response.getBody().readAllBytes()));
        } catch (IllegalArgumentException invalid) {
            // The client names the value of a header it cannot send, which here is the token.
            throw new PaymentGatewayException("Mercado Pago could not be called: a header is not valid, "
                    + "check the access token");
        }
    }

    /** What was answered. */
    record Answer(String what, int status, byte[] body) {

        boolean successful() {
            return status >= 200 && status < 300;
        }

        <T> T read(Class<T> type) {
            if (!successful()) {
                throw refusal();
            }
            try {
                T value = JSON.readValue(body, type);
                if (value != null) {
                    return value;
                }
            } catch (JacksonException unreadable) {
                // Its message quotes the answer.
            }
            throw new PaymentGatewayException("Mercado Pago answered something unreadable: could not " + what
                    + " (HTTP " + status + ")");
        }

        /** Only the status and the codes of the provider, never its sentences. */
        PaymentGatewayException refusal() {
            List<String> codes = new ArrayList<>();
            try {
                for (JsonNode error : JSON.readTree(body).path("errors")) {
                    String code = error.path("code").asString("");
                    if (CODE.matcher(code).matches()) {
                        codes.add(code);
                    }
                }
            } catch (JacksonException notJson) {
                // The status says enough.
            }
            return new PaymentGatewayException("Mercado Pago refused to " + what + ": HTTP " + status
                    + (codes.isEmpty() ? "" : " " + String.join(", ", codes)));
        }

        @Override
        public String toString() {
            return "Answer[" + what + ", " + status + "]";
        }
    }
}
