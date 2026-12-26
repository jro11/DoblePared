package com.courtbooking.shared.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

class ServletClientIpTest {

    private final ServletClientIp clientIp = new ServletClientIp();

    @AfterEach
    void resetRequestContext() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void returnsRemoteAddrAndIgnoresForwardedHeaders() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("198.51.100.7");
        request.addHeader("X-Forwarded-For", "203.0.113.1");
        request.addHeader("Forwarded", "for=203.0.113.2");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));

        assertThat(clientIp.current()).isEqualTo("198.51.100.7");
    }
}
