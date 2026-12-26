package com.courtbooking.shared;

/**
 * The client address of the current HTTP request, read only from
 * {@code HttpServletRequest.getRemoteAddr()}. Never reads {@code X-Forwarded-For}
 * or {@code Forwarded}: only a trusted proxy configured on the server may replace it.
 * Never store or log the returned IP.
 */
public interface ClientIp {

    String current();
}
