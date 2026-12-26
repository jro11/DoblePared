package com.courtbooking.shared.internal;

import com.courtbooking.shared.ClientIp;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** The single place in the application that reads the client IP from the servlet request. */
@Component
class ServletClientIp implements ClientIp {

    @Override
    public String current() {
        ServletRequestAttributes attributes =
                (ServletRequestAttributes) RequestContextHolder.currentRequestAttributes();
        return attributes.getRequest().getRemoteAddr();
    }
}
