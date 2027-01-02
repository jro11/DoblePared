package com.courtbooking.payment.internal.mercadopago;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * The {@code x-signature} header of a notification: {@code ts=…,v1=…}, where {@code v1} is the
 * HMAC-SHA256 of {@code id:{data.id};request-id:{x-request-id};ts:{ts};} with the webhook secret
 * (spec 04).
 *
 * <p>The documentation of Mercado Pago signs an alphanumeric id in lower case and its SDK signs it
 * as it arrives, so both are accepted. The age of {@code ts} is not checked: a notification sent
 * again keeps being true, and only the order id is taken from it.
 */
final class MercadoPagoSignature {

    private static final String ALGORITHM = "HmacSHA256";

    private MercadoPagoSignature() {
    }

    static boolean isValid(String header, String requestId, String dataId, String secret) {
        String key = secret.strip();
        String ts = part(header, "ts");
        String signature = part(header, "v1");
        if (key.isEmpty() || ts.isEmpty() || signature.isEmpty()) {
            return false;
        }
        return matches(signature, key, dataId, requestId, ts)
                || matches(signature, key, dataId.toLowerCase(Locale.ROOT), requestId, ts);
    }

    private static String part(String header, String name) {
        for (String part : header.split(",")) {
            int equals = part.indexOf('=');
            if (equals > 0 && part.substring(0, equals).strip().equals(name)) {
                return part.substring(equals + 1).strip();
            }
        }
        return "";
    }

    /** Compares in constant time. */
    private static boolean matches(String signature, String secret, String dataId, String requestId, String ts) {
        String manifest = "id:" + dataId + ";request-id:" + requestId + ";ts:" + ts + ";";
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), ALGORITHM));
            String expected = HexFormat.of().formatHex(mac.doFinal(manifest.getBytes(StandardCharsets.UTF_8)));
            return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                    signature.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException | InvalidKeyException unavailable) {
            throw new IllegalStateException("HMAC-SHA256 is not available", unavailable);
        }
    }
}
