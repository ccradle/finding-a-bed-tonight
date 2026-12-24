package org.fabt.shared.web;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.NoSuchElementException;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private final MessageSource messageSource;
    private final MeterRegistry meterRegistry;
    private final org.springframework.context.ApplicationEventPublisher eventPublisher;

    public GlobalExceptionHandler(MessageSource messageSource, MeterRegistry meterRegistry,
                                   org.springframework.context.ApplicationEventPublisher eventPublisher) {
        this.messageSource = messageSource;
        this.meterRegistry = meterRegistry;
        this.eventPublisher = eventPublisher;
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ErrorResponse> handleNoResource(NoResourceFoundException ex) {
        String path = ex.getResourcePath();
        String firstSegment = extractFirstPathSegment(path);
        Counter.builder("fabt.http.not_found.count")
                .tag("path_prefix", firstSegment)
                .tag("tenant_id", TenantContext.tenantTag())
                .register(meterRegistry)
                .increment();
        return ResponseEntity
                .status(HttpStatus.NOT_FOUND)
                .body(new ErrorResponse("not_found", "The requested resource was not found", 404));
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ErrorResponse> handleAccessDenied(AccessDeniedException ex) {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        String role = (auth != null && auth.getAuthorities() != null)
                ? auth.getAuthorities().stream().findFirst().map(Object::toString).orElse("none")
                : "anonymous";
        String path = extractFirstPathSegment(
                org.springframework.web.context.request.RequestContextHolder.currentRequestAttributes()
                        instanceof org.springframework.web.context.request.ServletRequestAttributes sra
                        ? sra.getRequest().getRequestURI() : "/");
        Counter.builder("fabt.http.access_denied.count")
                .tag("role", role)
                .tag("path_prefix", path)
                .register(meterRegistry)
                .increment();
        return ResponseEntity
                .status(HttpStatus.FORBIDDEN)
                .body(new ErrorResponse("access_denied", "Insufficient permissions", 403));
    }

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<ErrorResponse> handleAuthenticationException(AuthenticationException ex) {
        return ResponseEntity
                .status(HttpStatus.UNAUTHORIZED)
                .body(new ErrorResponse("unauthorized", "Authentication required", 401));
    }

    /**
     * A client dropped an async response (SSE stream closed, browser tab gone,
     * Playwright context torn down). Spring raises
     * {@link AsyncRequestNotUsableException} on the write, and when the emitter is
     * completed it dispatches that exception back through the DispatcherServlet
     * into this advice. Without this method the {@code Exception.class} catch-all
     * logged it at ERROR and then tried to write a JSON {@code ErrorResponse} onto a
     * committed {@code text/event-stream} response, producing a second WARN
     * ("No converter for ErrorResponse with preset Content-Type text/event-stream").
     * Observed 5x on prod during the v0.58.0 post-deploy smoke (issue #219).
     *
     * <p>Spring's own {@code ResponseEntityExceptionHandler} returns null for this
     * exception because the response is not usable. Here: {@code void} with a
     * {@link HttpServletResponse} parameter is the documented "fully handled, nothing
     * to write" shape. Routine, so DEBUG; counted so a disconnect storm is still
     * visible on the dashboard. Resolution order is by exception-type distance, so
     * this method wins over {@link #handleUnexpected(Exception)}
     * ({@code GlobalExceptionHandlerResolutionTest} pins that).
     */
    @ExceptionHandler(AsyncRequestNotUsableException.class)
    public void handleAsyncRequestNotUsable(AsyncRequestNotUsableException ex,
                                            jakarta.servlet.http.HttpServletResponse response) {
        log.debug("Async response no longer usable (client disconnected): {}", ex.getMessage());
        Counter.builder("fabt.http.async_client_disconnect.count")
                .description("Async/SSE responses that became unusable because the client went away")
                .register(meterRegistry)
                .increment();
    }

    /**
     * A path or query parameter that cannot be converted to its declared type,
     * e.g. a numeric notification id sent to a {@code UUID} path variable (#268).
     * This is a client error, so 400 and no ERROR log; the counter keeps a buggy
     * client visible on the dashboard. The rejected value is not echoed back.
     */
    @ExceptionHandler(org.springframework.beans.TypeMismatchException.class)
    public ResponseEntity<ErrorResponse> handleTypeMismatch(org.springframework.beans.TypeMismatchException ex) {
        // No converter registered for the target type is our misconfiguration, not
        // the client's mistake: keep it on the ERROR + 500 path.
        if (ex instanceof org.springframework.beans.ConversionNotSupportedException) {
            return handleUnexpected(ex);
        }
        String param = ex instanceof org.springframework.web.method.annotation.MethodArgumentTypeMismatchException mat
                ? mat.getName() : ex.getPropertyName();
        log.debug("Bad request: parameter '{}' has the wrong type", param);
        countClientError(HttpStatus.BAD_REQUEST.value(), ex);
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(new ErrorResponse("bad_request",
                        "Invalid value for parameter '" + (param == null ? "unknown" : param) + "'.", 400));
    }

    /** A missing or malformed request body (bad JSON, wrong field type). Client error: 400, no ERROR log. */
    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<ErrorResponse> handleUnreadableBody(
            org.springframework.http.converter.HttpMessageNotReadableException ex) {
        // The parser's message quotes the value it could not read, which can be a person's
        // coordinates (bed search location). Log what kind of failure it was, never the text.
        Throwable cause = ex.getMostSpecificCause();
        log.debug("Bad request: unreadable body ({})", cause.getClass().getSimpleName());
        countClientError(HttpStatus.BAD_REQUEST.value(), ex);
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(new ErrorResponse("bad_request", "The request body could not be read.", 400));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleUnexpected(Exception ex) {
        // Honor @ResponseStatus annotations (e.g., AvailabilityInvariantViolation → 422).
        // Without this check, the catch-all swallows them and returns 500.
        org.springframework.web.bind.annotation.ResponseStatus responseStatus =
                ex.getClass().getAnnotation(org.springframework.web.bind.annotation.ResponseStatus.class);
        if (responseStatus != null) {
            HttpStatus status = responseStatus.value();
            return ResponseEntity
                    .status(status)
                    .body(new ErrorResponse(status.name().toLowerCase(), ex.getMessage(), status.value()));
        }

        // Spring MVC framework exceptions that already know their HTTP status:
        // wrong method (405, with Allow), unsupported or unacceptable media type
        // (415/406), missing parameter or header (400), and so on. Before this
        // branch they all fell through to the ERROR + 500 path below; a crawler
        // sending GET to the POST-only /api/v1/auth/* endpoints produced 138
        // ERROR lines and 138 HTTP 500s on prod between 2026-12-19 and 12-20.
        if (ex instanceof org.springframework.web.ErrorResponse springError) {
            int code = springError.getStatusCode().value();
            if (code < 500) {
                log.debug("Client error {} ({}): {}", code, ex.getClass().getSimpleName(), ex.getMessage());
                countClientError(code, ex);
                HttpStatus status = HttpStatus.resolve(code);
                String error = status != null ? status.name().toLowerCase(Locale.ROOT) : "client_error";
                String detail = springError.getBody().getDetail();
                return ResponseEntity
                        .status(code)
                        .headers(springError.getHeaders())
                        .body(new ErrorResponse(error, detail != null ? detail : "The request was not accepted.", code));
            }
        }

        log.error("Unhandled exception", ex);
        Counter.builder("fabt.error.unhandled.count")
                .tag("exception_class", ex.getClass().getSimpleName())
                .register(meterRegistry)
                .increment();
        return ResponseEntity
                .status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new ErrorResponse("internal_error", "An unexpected error occurred", 500));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<ErrorResponse> handleIllegalArgument(IllegalArgumentException ex) {
        log.warn("Bad request (IllegalArgumentException): {}", ex.getMessage(), ex);
        Locale locale = LocaleContextHolder.getLocale();
        String message = messageSource.getMessage("error.bad_request", null, ex.getMessage(), locale);
        // Preserve the exception's specific detail in `context.detail` so
        // callers (operators + AI agents) get the actionable info even when
        // the i18n message is the generic "Invalid request" canned text.
        // (Slice 2D verify-round-2 W2: validateShelterTypes returns a
        // detailed message that listed valid enum values; without this
        // context relay the operator only saw the canned text.)
        java.util.Map<String, Object> context = new java.util.LinkedHashMap<>();
        if (ex.getMessage() != null) {
            context.put("detail", ex.getMessage());
        }
        // StructuredErrorException carries an explicit error code + optional
        // structured context fields for client-parseable UX (dv-policy-tenant-flag
        // change, ErrorCodes registry). Surface both in the response context
        // so the frontend can match on the code without parsing the message.
        if (ex instanceof org.fabt.shared.errors.StructuredErrorException sex) {
            context.put("errorCode", sex.errorCode());
            sex.context().forEach(context::putIfAbsent);
        }
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(new ErrorResponse("bad_request", message, 400, context));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<ErrorResponse> handleIllegalState(IllegalStateException ex) {
        log.warn("Conflict (IllegalStateException): {}", ex.getMessage());
        Locale locale = LocaleContextHolder.getLocale();
        String message = messageSource.getMessage("error.conflict", null, ex.getMessage(), locale);
        // The one conflict a client is told the reason for: the shelter's own staff
        // switched the group off, which search already shows to the same caller.
        if (ex instanceof org.fabt.shared.errors.NotAcceptingGuestsException off) {
            return ResponseEntity
                    .status(HttpStatus.CONFLICT)
                    .body(new ErrorResponse("conflict", message, 409, java.time.Instant.now(),
                            Map.of("errorCode", off.errorCode())));
        }
        return ResponseEntity
                .status(HttpStatus.CONFLICT)
                .body(new ErrorResponse("conflict", message, 409));
    }

    /**
     * Phase A3 D21 — cross-tenant ciphertext rejection. The decrypt path
     * detected that the kid in a v1 envelope resolves to a different
     * tenant than the caller requested. Mapped to 403 with the D3
     * envelope; an audit_events row tagged
     * {@code CROSS_TENANT_CIPHERTEXT_REJECTED} is published with the kid
     * + expected/actual tenants + actor + IP per warroom Q5 (audit
     * publish wired in a follow-up commit when the ApplicationEventPublisher
     * + ServletRequest accessors are confirmed; for now this handler
     * counters the metric and returns 403 cleanly).
     */
    @ExceptionHandler(org.fabt.shared.security.CrossTenantCiphertextException.class)
    public ResponseEntity<ErrorResponse> handleCrossTenantCiphertext(
            org.fabt.shared.security.CrossTenantCiphertextException ex) {
        log.warn("Cross-tenant ciphertext rejected: kid={} expected={} actual={}",
                ex.getKid(), ex.getExpectedTenantId(), ex.getActualTenantId());

        Counter.builder("fabt.security.cross_tenant_ciphertext_rejected.count")
                .tag("expected_tenant", ex.getExpectedTenantId().toString())
                .register(meterRegistry)
                .increment();

        // audit_events publish per warroom Q5 — JSONB shape:
        // {kid, expectedTenantId, actualTenantId, actorUserId, sourceIp}
        java.util.UUID actorUserId = currentActorUserId();
        String sourceIp = currentSourceIp();
        java.util.Map<String, Object> details = java.util.Map.of(
                "kid", ex.getKid().toString(),
                "expectedTenantId", ex.getExpectedTenantId().toString(),
                "actualTenantId", ex.getActualTenantId().toString(),
                "actorUserId", actorUserId == null ? "null" : actorUserId.toString(),
                "sourceIp", sourceIp == null ? "null" : sourceIp);
        eventPublisher.publishEvent(new AuditEventRecord(
                actorUserId,
                null, // no targetUserId — the target is a ciphertext, not a user
                AuditEventType.CROSS_TENANT_CIPHERTEXT_REJECTED,
                details,
                sourceIp));

        return ResponseEntity
                .status(HttpStatus.FORBIDDEN)
                .body(new ErrorResponse("cross_tenant",
                        "Ciphertext does not belong to the requested tenant.", 403));
    }

    private static java.util.UUID currentActorUserId() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || auth.getName() == null) return null;
        try {
            return java.util.UUID.fromString(auth.getName());
        } catch (IllegalArgumentException notAUuid) {
            return null;
        }
    }

    private static String currentSourceIp() {
        try {
            var attrs = org.springframework.web.context.request.RequestContextHolder.currentRequestAttributes();
            if (attrs instanceof org.springframework.web.context.request.ServletRequestAttributes sra) {
                return sra.getRequest().getRemoteAddr();
            }
        } catch (IllegalStateException noRequestBound) {
            // happens when called outside a request context (e.g., from a scheduled task)
        }
        return null;
    }

    /**
     * Phase A4 D25 — cross-tenant JWT rejection. JwtService.validate
     * detected that the JWT's kid resolves to a different tenant than
     * the body claim's tenantId — the kid-confusion attack. Mapped to
     * 403 with the D3 envelope. An audit_events row tagged
     * {@code CROSS_TENANT_JWT_REJECTED} is published per warroom W1
     * with enriched JSONB shape including the offending JWT's body
     * claims for incident-response forensics.
     */
    @ExceptionHandler(org.fabt.shared.security.CrossTenantJwtException.class)
    public ResponseEntity<ErrorResponse> handleCrossTenantJwt(
            org.fabt.shared.security.CrossTenantJwtException ex) {
        log.warn("Cross-tenant JWT rejected: kid={} expected={} actual={} sub={}",
                ex.getKid(), ex.getExpectedTenantId(), ex.getActualTenantId(),
                ex.getClaimsSub());

        // C-A4-1: the unknown-kid path constructs the exception with
        // expectedTenantId=null (the body claim wasn't even parsed). NPE-guard
        // every dereference. Use literal "unknown" so dashboards + audit
        // queries can still group by tag value without filtering null.
        String expectedTag = ex.getExpectedTenantId() == null
                ? "unknown" : ex.getExpectedTenantId().toString();
        Counter.builder("fabt.security.cross_tenant_jwt_rejected.count")
                .tag("expected_tenant", expectedTag)
                .register(meterRegistry)
                .increment();

        java.util.UUID actorUserId = currentActorUserId();
        String sourceIp = currentSourceIp();
        java.util.Map<String, Object> details = new java.util.LinkedHashMap<>();
        details.put("kid", ex.getKid().toString());
        details.put("expectedTenantId", expectedTag);
        details.put("actualTenantId", ex.getActualTenantId().toString());
        details.put("actorUserId", actorUserId == null ? "null" : actorUserId.toString());
        details.put("sourceIp", sourceIp == null ? "null" : sourceIp);
        // W1 — enriched body-claim fields. claimsTenantId mirrors expected
        // (the body's tenantId == what we expected the kid to resolve to).
        details.put("claimsTenantId", expectedTag);
        details.put("claimsSub", ex.getClaimsSub() == null ? "null" : ex.getClaimsSub().toString());
        details.put("claimsIat", ex.getClaimsIat() == null ? "null" : ex.getClaimsIat());
        details.put("claimsExp", ex.getClaimsExp() == null ? "null" : ex.getClaimsExp());
        eventPublisher.publishEvent(new AuditEventRecord(
                actorUserId, null, AuditEventType.CROSS_TENANT_JWT_REJECTED,
                details, sourceIp));

        return ResponseEntity
                .status(HttpStatus.FORBIDDEN)
                .body(new ErrorResponse("cross_tenant",
                        "JWT does not belong to the requested tenant.", 403));
    }

    /**
     * Phase A4 D26 — revoked-kid JWT. The kid is on the
     * {@code jwt_revocations} blocklist. Mapped to 401 (NOT 403) — this
     * is an expired-credential scenario; clients should re-authenticate.
     * No audit event (would flood the log post-rotation as every
     * in-flight prior-generation token fails this way until natural
     * expiry); just the per-replica counter for visibility.
     */
    @ExceptionHandler(org.fabt.shared.security.RevokedJwtException.class)
    public ResponseEntity<ErrorResponse> handleRevokedJwt(
            org.fabt.shared.security.RevokedJwtException ex) {
        log.debug("Revoked JWT validated: kid={}", ex.getKid());
        Counter.builder("fabt.security.revoked_jwt_validate.count")
                .register(meterRegistry)
                .increment();
        return ResponseEntity
                .status(HttpStatus.UNAUTHORIZED)
                .body(new ErrorResponse("token_revoked",
                        "Token has been revoked. Re-authenticate.", 401));
    }

    @ExceptionHandler(NoSuchElementException.class)
    public ResponseEntity<ErrorResponse> handleNotFound(NoSuchElementException ex) {
        log.warn("Not found (NoSuchElementException): {}", ex.getMessage());
        // D9 (cross-tenant-isolation-audit Phase 4.4): emit counter on
        // EVERY tenant-owned resource 404, intentionally not distinguishing
        // cross-tenant probes from legitimate "not found" — both look
        // identical by design (D3: 404-not-403).
        Counter.builder("fabt.security.cross_tenant_404s")
                .tag("resource_type", extractResourceType(ex.getMessage()))
                .register(meterRegistry)
                .increment();
        Locale locale = LocaleContextHolder.getLocale();
        String message = messageSource.getMessage("error.not_found", null, ex.getMessage(), locale);
        return ResponseEntity
                .status(HttpStatus.NOT_FOUND)
                .body(new ErrorResponse("not_found", message, 404));
    }

    @ExceptionHandler(DuplicateKeyException.class)
    public ResponseEntity<ErrorResponse> handleDuplicateKey(DuplicateKeyException ex) {
        log.warn("Duplicate key: {}", ex.getMessage());
        Locale locale = LocaleContextHolder.getLocale();
        String message = messageSource.getMessage("error.duplicate_entry", null,
                "A record with this identifier already exists.", locale);
        return ResponseEntity
                .status(HttpStatus.CONFLICT)
                .body(new ErrorResponse("duplicate_entry", message, 409));
    }

    @ExceptionHandler(org.springframework.dao.DataAccessException.class)
    public ResponseEntity<ErrorResponse> handleDataAccess(org.springframework.dao.DataAccessException ex) {
        log.warn("Data access failure (retries exhausted): {}", ex.getMessage());
        Locale locale = LocaleContextHolder.getLocale();
        String message = messageSource.getMessage("error.conflict", null,
                "The operation could not be completed due to a temporary conflict. Please try again.", locale);
        return ResponseEntity
                .status(HttpStatus.CONFLICT)
                .body(new ErrorResponse("conflict", message, 409));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> handleValidation(MethodArgumentNotValidException ex) {
        log.warn("Validation failed: {}", ex.getMessage());
        Locale locale = LocaleContextHolder.getLocale();
        String message = messageSource.getMessage("error.validation_failed", null,
                "Request validation failed.", locale);

        List<Map<String, String>> fieldErrors = ex.getBindingResult().getFieldErrors().stream()
                .map(error -> Map.of(
                        "field", error.getField(),
                        "rejected_value", String.valueOf(error.getRejectedValue()),
                        "reason", error.getDefaultMessage() != null ? error.getDefaultMessage() : "invalid"
                ))
                .toList();

        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(new ErrorResponse(
                        "validation_failed",
                        message,
                        400,
                        Map.of("field_errors", fieldErrors)
                ));
    }

    @ExceptionHandler(org.springframework.web.multipart.MaxUploadSizeExceededException.class)
    public ResponseEntity<ErrorResponse> handleMaxUploadSize(
            org.springframework.web.multipart.MaxUploadSizeExceededException ex) {
        log.warn("File upload too large: {}", ex.getMessage());
        return ResponseEntity
                .status(413)
                .body(new ErrorResponse("file_too_large",
                        "File exceeds the maximum upload size of 10MB.", 413));
    }

    /**
     * Client-error counter. Tags are bounded: an HTTP status and an exception
     * class name. Never tag with the path (crawlers would explode the series).
     */
    private void countClientError(int status, Exception ex) {
        Counter.builder("fabt.http.client_error.count")
                .description("Requests rejected as client errors by the global exception handler")
                .tag("status", Integer.toString(status))
                .tag("exception_class", ex.getClass().getSimpleName())
                .register(meterRegistry)
                .increment();
    }

    private static String extractFirstPathSegment(String path) {
        if (path == null || path.isBlank()) return "/";
        String trimmed = path.startsWith("/") ? path.substring(1) : path;
        int slash = trimmed.indexOf('/');
        return "/" + (slash > 0 ? trimmed.substring(0, slash) : trimmed);
    }

    /**
     * Extract a lowercase resource type from a NoSuchElementException
     * message like "Shelter not found: 123..." → "shelter". Falls back
     * to "unknown" for unrecognized formats.
     */
    private static String extractResourceType(String message) {
        if (message == null) return "unknown";
        int idx = message.toLowerCase(java.util.Locale.ROOT).indexOf(" not found");
        if (idx <= 0) return "unknown";
        return message.substring(0, idx).toLowerCase(java.util.Locale.ROOT)
                .replaceAll("[^a-z_]", "_").trim();
    }
}
