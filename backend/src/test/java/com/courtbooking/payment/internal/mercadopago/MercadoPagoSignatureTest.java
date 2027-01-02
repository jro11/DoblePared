package com.courtbooking.payment.internal.mercadopago;

import static com.courtbooking.payment.internal.mercadopago.Signatures.header;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.Locale;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MercadoPagoSignatureTest {

    private static final String SECRET = "an-invented-webhook-secret";
    private static final String ORDER = "ORDTST01INVENTED";
    private static final String REQUEST = "5f0b7c9a-request";
    private static final String TS = "1742505638683";

    @Test
    void ac_04_02_theSignatureOfTheManifestIsValid() {
        assertThat(isValid(header(SECRET, ORDER, REQUEST, TS), REQUEST, ORDER)).isTrue();
    }

    /** The documentation signs the id in lower case and the official SDK does not change it. */
    @Test
    void ac_04_02_theIdMayBeSignedInLowerCase() {
        assertThat(isValid(header(SECRET, ORDER.toLowerCase(Locale.ROOT), REQUEST, TS), REQUEST, ORDER)).isTrue();
    }

    @Test
    void ac_04_02_theOrderOfThePartsAndTheirSpacesDoNotMatter() {
        String[] part = header(SECRET, ORDER, REQUEST, TS).split(",");

        assertThat(isValid(" " + part[1] + " , " + part[0], REQUEST, ORDER)).isTrue();
    }

    @Test
    void ac_04_02_anythingSignedWithAnotherSecretOrAboutSomethingElseIsInvalid() {
        String signed = header(SECRET, ORDER, REQUEST, TS);

        assertThat(isValid(header("another-secret", ORDER, REQUEST, TS), REQUEST, ORDER)).isFalse();
        assertThat(isValid(signed, REQUEST, "ORDTST01OTHER")).isFalse();
        assertThat(isValid(signed, "another-request", ORDER)).isFalse();
        assertThat(isValid(signed.replace("ts=" + TS, "ts=1742505638684"), REQUEST, ORDER)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "garbage", "ts=1742505638683", "v1=abc", "ts=,v1=", "ts=1742505638683,v1=not-hex",
            "=,=,", "ts=1742505638683,v1=00"})
    void ac_04_02_aMalformedHeaderIsInvalid(String header) {
        assertThat(isValid(header, REQUEST, ORDER)).isFalse();
    }

    /** A secret pasted into a settings file often brings a space or a line break with it. */
    @Test
    void ac_04_02_theSpacesAroundTheSecretDoNotCount() {
        assertThat(MercadoPagoSignature.isValid(header(SECRET, ORDER, REQUEST, TS), REQUEST, ORDER,
                " " + SECRET + "\n")).isTrue();
    }

    @Test
    void ac_04_02_withoutASecretNothingIsValid() {
        assertThat(MercadoPagoSignature.isValid("ts=1,v1=00", REQUEST, ORDER, "")).isFalse();
    }

    private static boolean isValid(String header, String requestId, String dataId) {
        return MercadoPagoSignature.isValid(header, requestId, dataId, SECRET);
    }
}
