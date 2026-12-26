package com.courtbooking.identity.internal;

import com.courtbooking.shared.ClientIp;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Manages the HTTP session, Spring Security context and session revocation across devices.
 */
@Component
class HttpSessionManager {

    private final FindByIndexNameSessionRepository<? extends Session> sessions;
    private final ClientIp clientIp;
    private final SecurityContextRepository securityContextRepository = new HttpSessionSecurityContextRepository();

    HttpSessionManager(FindByIndexNameSessionRepository<? extends Session> sessions, ClientIp clientIp) {
        this.sessions = sessions;
        this.clientIp = clientIp;
    }

    /** Direct remote address only; never reads X-Forwarded-For (T-109 configures trusted proxy). */
    String clientIp() {
        return clientIp.current();
    }

    void signIn(UUID userId) {
        ServletRequestAttributes attributes = currentAttributes();
        HttpServletRequest request = attributes.getRequest();
        HttpServletResponse response = attributes.getResponse();

        // Session fixation protection: rotate the session id when a session already exists.
        if (request.getSession(false) != null) {
            request.changeSessionId();
        }

        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated(userId.toString(), null, List.of()));
        SecurityContextHolder.setContext(context);
        securityContextRepository.saveContext(context, request, response);
    }

    void signOut() {
        HttpServletRequest request = currentRequest();
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
        SecurityContextHolder.clearContext();
    }

    void revokeAllSessions(UUID userId) {
        String principalName = userId.toString();
        Set<String> sessionIds = Set.copyOf(sessions.findByPrincipalName(principalName).keySet());

        String currentSessionId = invalidateCurrentIfMatches(sessionIds);
        for (String sessionId : sessionIds) {
            if (!sessionId.equals(currentSessionId)) {
                sessions.deleteById(sessionId);
            }
        }
    }

    private String invalidateCurrentIfMatches(Set<String> sessionIds) {
        RequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        if (!(attributes instanceof ServletRequestAttributes servletAttributes)) {
            return null;
        }
        HttpSession current = servletAttributes.getRequest().getSession(false);
        if (current != null && sessionIds.contains(current.getId())) {
            String id = current.getId();
            current.invalidate();
            SecurityContextHolder.clearContext();
            return id;
        }
        return null;
    }

    private static HttpServletRequest currentRequest() {
        return currentAttributes().getRequest();
    }

    private static ServletRequestAttributes currentAttributes() {
        return (ServletRequestAttributes) RequestContextHolder.currentRequestAttributes();
    }
}
