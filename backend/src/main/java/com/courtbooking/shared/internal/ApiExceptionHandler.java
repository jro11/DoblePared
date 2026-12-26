package com.courtbooking.shared.internal;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.api.model.FieldError;
import com.courtbooking.shared.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.ElementKind;
import jakarta.validation.Path;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import org.postgresql.util.PSQLException;
import org.postgresql.util.ServerErrorMessage;
import org.springframework.beans.TypeMismatchException;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * The only error handler. Every error leaves as problem+json with a stable code and no
 * sentences: the frontend translates the code.
 */
@RestControllerAdvice
class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    private static final String EXCLUSION_VIOLATION = "23P01";
    private static final String OVERLAP_CONSTRAINT = "booking_no_overlap";

    @ExceptionHandler(ApiException.class)
    ResponseEntity<Object> handleApiException(ApiException exception, WebRequest request) {
        ProblemDetail problem = problem(Problems.statusOf(exception.code()), exception.code(), request);
        if (!exception.conflicts().isEmpty()) {
            problem.setProperty("conflicts", exception.conflicts());
        }
        return send(exception, problem, new HttpHeaders(), request);
    }

    @ExceptionHandler(AuthenticationException.class)
    ResponseEntity<Object> handleAuthentication(AuthenticationException exception, WebRequest request) {
        return send(exception, ErrorCode.UNAUTHENTICATED, request);
    }

    /** Also a missing or wrong CSRF token. */
    @ExceptionHandler(AccessDeniedException.class)
    ResponseEntity<Object> handleAccessDenied(AccessDeniedException exception, WebRequest request) {
        return send(exception, ErrorCode.FORBIDDEN, request);
    }

    /**
     * Parameters of the generated API interfaces, which are {@code @Validated}. A
     * violation anywhere else is our bug, not a bad request.
     */
    @ExceptionHandler(ConstraintViolationException.class)
    ResponseEntity<Object> handleConstraintViolation(ConstraintViolationException exception, WebRequest request) {
        if (!exception.getConstraintViolations().stream().allMatch(ApiExceptionHandler::isRequestParameter)) {
            return handleUnexpected(exception, request);
        }
        List<FieldError> errors = exception.getConstraintViolations().stream()
                .map(violation -> new FieldError(fieldOf(violation), codeOf(violation)))
                .toList();
        return sendInvalid(exception, errors, request);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Object> handleUnexpected(Exception exception, WebRequest request) {
        if (isBookingOverlap(exception)) {
            return send(exception, ErrorCode.SLOT_TAKEN, request);
        }
        logger.error("Unhandled exception", exception);
        return send(exception, ErrorCode.INTERNAL_ERROR, request);
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(MethodArgumentNotValidException exception,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        List<FieldError> errors = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> new FieldError(error.getField(), Objects.requireNonNullElse(error.getCode(), "Invalid")))
                .toList();
        return sendInvalid(exception, errors, request);
    }

    @Override
    protected ResponseEntity<Object> handleTypeMismatch(TypeMismatchException exception, HttpHeaders headers,
            HttpStatusCode status, WebRequest request) {
        String field = exception instanceof MethodArgumentTypeMismatchException mismatch
                ? mismatch.getName()
                : exception.getPropertyName();
        return sendInvalid(exception, List.of(new FieldError(String.valueOf(field), "TypeMismatch")), request);
    }

    @Override
    protected ResponseEntity<Object> handleMissingServletRequestParameter(
            MissingServletRequestParameterException exception, HttpHeaders headers, HttpStatusCode status,
            WebRequest request) {
        return sendInvalid(exception, List.of(new FieldError(exception.getParameterName(), "NotNull")), request);
    }

    @Override
    protected ResponseEntity<Object> handleServletRequestBindingException(ServletRequestBindingException exception,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        if (exception instanceof MissingRequestHeaderException missing) {
            return sendInvalid(exception, List.of(new FieldError(missing.getHeaderName(), "NotNull")), request);
        }
        return super.handleServletRequestBindingException(exception, headers, status, request);
    }

    /** Every other error of Spring MVC ends here. Its default body has English text; it is replaced. */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(Exception exception, Object body, HttpHeaders headers,
            HttpStatusCode status, WebRequest request) {
        if (status.is5xxServerError()) {
            logger.error("Unhandled exception", exception);
        }
        return send(exception, problem(status, Problems.codeFor(status), request), headers, request);
    }

    private ResponseEntity<Object> sendInvalid(Exception exception, List<FieldError> errors, WebRequest request) {
        ProblemDetail problem = problem(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, request);
        problem.setProperty("errors", errors.stream()
                .sorted(Comparator.comparing(FieldError::getField).thenComparing(FieldError::getCode))
                .toList());
        return send(exception, problem, new HttpHeaders(), request);
    }

    private ResponseEntity<Object> send(Exception exception, ErrorCode code, WebRequest request) {
        return send(exception, problem(Problems.statusOf(code), code, request), new HttpHeaders(), request);
    }

    private ResponseEntity<Object> send(Exception exception, ProblemDetail problem, HttpHeaders headers,
            WebRequest request) {
        HttpHeaders problemHeaders = new HttpHeaders();
        problemHeaders.addAll(headers);
        // Set explicitly, so a request that accepts only HTML still gets the error.
        problemHeaders.setContentType(MediaType.APPLICATION_PROBLEM_JSON);
        // The parent does nothing when the response was already sent.
        return super.handleExceptionInternal(exception, problem, problemHeaders,
                HttpStatusCode.valueOf(problem.getStatus()), request);
    }

    private static ProblemDetail problem(HttpStatusCode status, ErrorCode code, WebRequest request) {
        HttpServletRequest servletRequest = ((ServletWebRequest) request).getRequest();
        return Problems.of(status, code, servletRequest);
    }

    /** The one database error that is part of a flow: two bookings for the same time. */
    private static boolean isBookingOverlap(Throwable exception) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof PSQLException sql
                    && EXCLUSION_VIOLATION.equals(sql.getSQLState())) {
                ServerErrorMessage serverError = sql.getServerErrorMessage();
                if (serverError != null && OVERLAP_CONSTRAINT.equals(serverError.getConstraint())) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean isRequestParameter(ConstraintViolation<?> violation) {
        boolean ofAController = AnnotatedElementUtils.hasAnnotation(violation.getRootBeanClass(), RestController.class);
        for (Path.Node node : violation.getPropertyPath()) {
            if (node.getKind() == ElementKind.PARAMETER) {
                return ofAController;
            }
        }
        return false;
    }

    private static String fieldOf(ConstraintViolation<?> violation) {
        String name = "";
        for (Path.Node node : violation.getPropertyPath()) {
            if (node.getName() != null) {
                name = node.getName();
            }
        }
        return name;
    }

    private static String codeOf(ConstraintViolation<?> violation) {
        return violation.getConstraintDescriptor().getAnnotation().annotationType().getSimpleName();
    }
}
