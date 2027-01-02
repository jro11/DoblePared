package com.courtbooking.payment.internal.mercadopago;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** The {@code x-signature} header as spec 04 describes it, for the tests to send. */
final class Signatures {

    private Signatures() {
    }

    static String header(String secret, String dataId, String requestId, String ts) {
        return "ts=" + ts + ",v1=" + hmac(secret, "id:" + dataId + ";request-id:" + requestId + ";ts:" + ts + ";");
    }

    static String hmac(String secret, String text) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(text.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
