package org.fabt.auth.api;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.security.SecureRandom;
import java.util.HexFormat;
import org.fabt.auth.domain.User;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.auth.repository.UserRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;

import org.fabt.auth.service.AccessCodeService;
import org.fabt.auth.service.JwtService;
import org.fabt.auth.service.LoginThrottleService;
import org.fabt.auth.service.RefreshTokenService;
import org.fabt.auth.service.PasswordResetService;
import org.fabt.auth.service.PasswordService;
import org.fabt.auth.service.TotpService;
import org.fabt.shared.web.TenantContext;
import org.fabt.tenant.domain.Tenant;
import org.fabt.tenant.service.TenantService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    /** Exported as fabt_auth_login_attempts_count_total{tenant,outcome}; the FabtLoginCooldownSpike denominator (AuthThrottleCounterPrometheusNameTest pins it). */
    public static final String METRIC_LOGIN_ATTEMPTS = "fabt.auth.login_attempts.count";

    private static final Logger log = LoggerFactory.getLogger(AuthController.class);

    @Value("${spring.mail.host:}")
    private String mailHost;

    private final TenantService tenantService;
    private final UserRepository userRepository;
    private final PasswordService passwordService;
    private final JwtService jwtService;
    private final TotpService totpService;
    private final AccessCodeService accessCodeService;
    private final PasswordResetService passwordResetService;
    private final ObjectMapper objectMapper;
    private final ApplicationEventPublisher eventPublisher;
    private final LoginThrottleService loginThrottleService;
    private final RefreshTokenService refreshTokenService;
    private final MeterRegistry meterRegistry;
    /**
     * Decoy bcrypt hash over a random secret, generated at startup with the production
     * cost factor (PlatformAuthService pattern). Every refusal path that does not evaluate
     * a real password (unknown tenant, unknown email, cooldown, disabled) runs the matcher
     * against it so the five refusal paths are indistinguishable by timing (design D3).
     */
    private final String decoyPasswordHash;

    // mfaToken attempt tracking: jti → attempt count (Caffeine cache, 5-min TTL)
    @org.fabt.shared.security.TenantUnscopedCache("MFA JTI is a UUID generated per mfaToken issuance — globally unique across all tenants; attempt counter per-JTI tracks brute-force attempts on that specific token, not tenant-bearing data")
    private final Cache<String, Integer> mfaAttempts = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofMinutes(5))
            .maximumSize(10000)
            .build();

    // mfaToken single-use blocklist: jti → true (Caffeine cache, 5-min TTL)
    @org.fabt.shared.security.TenantUnscopedCache("MFA JTI single-use blocklist; JTI is globally unique; blocklist entry prevents token replay across all tenants")
    private final Cache<String, Boolean> mfaBlocklist = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofMinutes(5))
            .maximumSize(10000)
            .build();

    public AuthController(TenantService tenantService,
                          UserRepository userRepository,
                          PasswordService passwordService,
                          JwtService jwtService,
                          TotpService totpService,
                          AccessCodeService accessCodeService,
                          PasswordResetService passwordResetService,
                          ObjectMapper objectMapper,
                          ApplicationEventPublisher eventPublisher,
                          LoginThrottleService loginThrottleService,
                          RefreshTokenService refreshTokenService,
                          MeterRegistry meterRegistry) {
        this.tenantService = tenantService;
        this.userRepository = userRepository;
        this.passwordService = passwordService;
        this.jwtService = jwtService;
        this.totpService = totpService;
        this.accessCodeService = accessCodeService;
        this.passwordResetService = passwordResetService;
        this.objectMapper = objectMapper;
        this.eventPublisher = eventPublisher;
        this.loginThrottleService = loginThrottleService;
        this.refreshTokenService = refreshTokenService;
        this.meterRegistry = meterRegistry;
        byte[] decoySeed = new byte[32];
        new SecureRandom().nextBytes(decoySeed);
        this.decoyPasswordHash = passwordService.hash(HexFormat.of().formatHex(decoySeed));
    }

    @Operation(
            summary = "Authenticate a user and obtain JWT tokens",
            description = "Authenticates a user by tenant slug, email, and password. On success, " +
                    "returns an access token (short-lived, used in Authorization: Bearer header) " +
                    "and a refresh token (long-lived, used to obtain new access tokens without " +
                    "re-entering credentials). The tenant slug identifies which CoC organization " +
                    "the user belongs to — the same email can exist under different tenants. " +
                    "Returns 401 with {\"message\": \"Invalid credentials\"} if the tenant slug, " +
                    "email, or password is wrong. The error intentionally does not distinguish " +
                    "between unknown tenant, unknown user, or wrong password to prevent enumeration. " +
                    "No authentication header is required for this endpoint."
    )
    @PostMapping("/login")
    public ResponseEntity<?> login(@Valid @RequestBody LoginRequest request, HttpServletRequest httpRequest) {
        // auth-brute-force-and-refresh-rotation (design D1-D3, #247): per-account throttle,
        // identical status/body/timing on every refusal path, failures counted only when
        // a real password was evaluated. getRemoteAddr() is the true client address after
        // Tomcat's RemoteIpValve (edge change); it is used for audit rows only.
        String clientIp = httpRequest.getRemoteAddr();

        Tenant tenant = tenantService.findBySlug(request.tenantSlug()).orElse(null);
        if (tenant == null) {
            return refuse(request.password(), null, "unknown_tenant");
        }

        User user = userRepository.findByTenantIdAndEmail(tenant.getId(), request.email()).orElse(null);
        if (user == null) {
            return refuse(request.password(), tenant.getId(), "unknown_user");
        }

        // Deactivated accounts keep their distinct message (design D3, accepted divergence):
        // it discloses only that an administrator acted, which the user already knows.
        if (!user.isActive()) {
            passwordService.matches(request.password(), decoyPasswordHash);
            attempts(tenant.getId(), "deactivated").increment();
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Account deactivated. Contact your administrator."));
        }

        // Cooldown / disabled: refuse WITHOUT evaluating the password (does not count, does not extend).
        LoginThrottleService.ThrottleState state = loginThrottleService.evaluate(user.getId(), tenant.getId());
        if (state.refused()) {
            return refuse(request.password(), tenant.getId(), state.disabled() ? "disabled" : "cooldown");
        }

        if (!passwordService.matches(request.password(), user.getPasswordHash())) {
            loginThrottleService.recordFailure(user.getId(), tenant.getId(), clientIp);
            attempts(tenant.getId(), "wrong_password").increment();
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid credentials"));
        }

        int priorStreak = state.failedCount();
        loginThrottleService.recordSuccess(user.getId(), tenant.getId());
        if (priorStreak >= 3) {
            // ASVS 6.3.5: success after failures is auditable. Event-bus path (the request succeeds);
            // bind the tenant like /access-code does because no TenantContextFilter ran pre-auth.
            Map<String, Object> details = Map.of("priorStreak", priorStreak);
            TenantContext.runWithContext(user.getTenantId(), user.getId(), false, () ->
                    eventPublisher.publishEvent(new AuditEventRecord(user.getId(), user.getId(),
                            AuditEventType.LOGIN_SUCCESS_AFTER_FAILURES, details, clientIp)));
        }
        attempts(tenant.getId(), "success").increment();

        // If TOTP enabled, return mfaRequired instead of tokens (two-phase login)
        if (user.isTotpEnabled()) {
            String mfaToken = jwtService.generateMfaToken(user);
            log.info("MFA required for user {} (tenant {})", user.getId(), tenant.getId());
            return ResponseEntity.ok(Map.of(
                    "mfaRequired", true,
                    "mfaToken", mfaToken
            ));
        }

        // Generate tokens (include tenant name for display in header); the refresh token
        // opens a new family (design D7).
        String accessToken = jwtService.generateAccessToken(user, tenant.getName());
        String refreshToken = refreshTokenService.issueFamily(user).token();

        return ResponseEntity.ok(new TokenResponse(accessToken, refreshToken, jwtService.getAccessTokenExpirySeconds()));
    }

    /**
     * The one refusal shape for unknown tenant, unknown email, cooldown and disabled
     * password authentication: decoy bcrypt compare (same cost as a real verify), the
     * generic 401 body, no Retry-After. The presented email is never logged.
     */
    private ResponseEntity<?> refuse(String presentedPassword, UUID tenantId, String outcome) {
        passwordService.matches(presentedPassword, decoyPasswordHash);
        attempts(tenantId, outcome).increment();
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(new ErrorBody("Invalid credentials"));
    }

    /** fabt.auth.login_attempts.count{tenant,outcome} — the denominator for the cooldown-spike alert (design D5). */
    private Counter attempts(UUID tenantId, String outcome) {
        return Counter.builder(METRIC_LOGIN_ATTEMPTS)
                .tag("tenant", tenantId == null ? "unknown" : tenantId.toString())
                .tag("outcome", outcome)
                .register(meterRegistry);
    }

    @Operation(
            summary = "Rotate a refresh token: new access token + NEW refresh token",
            description = "Accepts a valid, unused refresh token and returns a new access token together " +
                    "with a new refresh token in the same family; the presented token is marked used. " +
                    "Presenting a used token again within ten seconds (two tabs refreshing at once) " +
                    "returns the same successor; presenting it later is treated as theft — the whole " +
                    "family is revoked and the response is 401. Returns 401 if the token is expired, " +
                    "malformed, not of type 'refresh', unknown, revoked, or if the user no longer exists. " +
                    "No authentication header is required — the refresh token in the body is the credential."
    )
    @PostMapping("/refresh")
    public ResponseEntity<?> refresh(@Valid @RequestBody RefreshRequest request, HttpServletRequest httpRequest) {
        JwtService.JwtClaims claims;
        try {
            claims = jwtService.validateToken(request.refreshToken());
        } catch (Exception e) {
            log.debug("Token refresh failed: {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid refresh token"));
        }

        if (!"refresh".equals(claims.type())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid refresh token"));
        }

        User user = userRepository.findById(claims.userId()).orElse(null);
        if (user == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid refresh token"));
        }

        // Design D7: compare-and-set rotation with family tracking; D8 leeway re-issue.
        RefreshTokenService.RotationResult rotation = refreshTokenService.rotate(claims, httpRequest.getRemoteAddr());
        if (!rotation.accepted()) {
            log.debug("Token refresh rejected: {}", rotation.reason());
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid refresh token"));
        }

        String accessToken = jwtService.generateAccessToken(user);
        return ResponseEntity.ok(new TokenResponse(accessToken, rotation.refreshToken(), jwtService.getAccessTokenExpirySeconds()));
    }

    @Operation(
            summary = "Log out: revoke the refresh-token family",
            description = "Accepts a refresh token and revokes every token in its family. Returns 204 " +
                    "whether the token is known, unknown, expired, malformed or already revoked, so " +
                    "logout cannot be used to probe token state. The SPA calls this on every sign-out " +
                    "before clearing local storage. No authentication header is required."
    )
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@RequestBody(required = false) RefreshRequest request) {
        if (request != null && request.refreshToken() != null) {
            try {
                JwtService.JwtClaims claims = jwtService.validateToken(request.refreshToken());
                if ("refresh".equals(claims.type())) {
                    refreshTokenService.logout(claims);
                }
            } catch (Exception e) {
                log.debug("Logout with an unusable token: {}", e.getMessage());
            }
        }
        return ResponseEntity.noContent().build();
    }

    @Operation(
            summary = "Request password reset via email",
            description = "Sends a password reset link to the user's email if SMTP is configured. "
                    + "Always returns 200 regardless of whether the email exists (no account enumeration).")
    @PostMapping("/forgot-password")
    public ResponseEntity<?> forgotPassword(@RequestBody Map<String, String> body) {
        String message = "If the email exists, a reset link has been sent.";

        if (mailHost == null || mailHost.isBlank()) {
            log.debug("Forgot password requested but SMTP not configured");
            return ResponseEntity.ok(Map.of("message", message));
        }

        String email = body.get("email");
        String tenantSlug = body.get("tenantSlug");
        if (email != null && tenantSlug != null) {
            passwordResetService.requestReset(email.trim(), tenantSlug.trim());
        }

        // Always 200 — no account enumeration (D8)
        return ResponseEntity.ok(Map.of("message", message));
    }

    @Operation(
            summary = "Reset password via email token",
            description = "Accepts a password reset token and new password. "
                    + "Invalidates the token and all existing JWTs for the user.")
    @PostMapping("/reset-password")
    public ResponseEntity<?> resetPassword(@Valid @RequestBody EmailResetRequest request) {
        boolean success = passwordResetService.resetPassword(request.token().trim(), request.newPassword());
        if (!success) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "invalid_token",
                    "message", "Invalid or expired reset token"));
        }

        return ResponseEntity.ok(Map.of("message", "Password has been reset. Please sign in with your new password."));
    }

    @Operation(
            summary = "Get available authentication capabilities",
            description = "Returns which auth features are configured on this server. "
                    + "Frontend uses this to conditionally show/hide Forgot Password link and 2FA enrollment.")
    @GetMapping("/capabilities")
    public ResponseEntity<?> getCapabilities() {
        return ResponseEntity.ok(Map.of(
                "emailResetAvailable", mailHost != null && !mailHost.isBlank(),
                "totpAvailable", totpService.isEncryptionConfigured(),
                "accessCodeAvailable", true
        ));
    }

    @Operation(
            summary = "Log in with a one-time access code",
            description = "Accepts email, tenant slug, and one-time access code generated by an admin. "
                    + "On success, issues JWTs with mustChangePassword=true — the user must set a new "
                    + "password before accessing any other endpoint.")
    @PostMapping("/access-code")
    public ResponseEntity<?> accessCodeLogin(@RequestBody Map<String, String> body, jakarta.servlet.http.HttpServletRequest request) {
        String email = body.get("email");
        String tenantSlug = body.get("tenantSlug");
        String code = body.get("code");

        if (email == null || tenantSlug == null || code == null) {
            return ResponseEntity.badRequest().body(new ErrorBody("email, tenantSlug, and code are required"));
        }

        User user = accessCodeService.validateCode(email, tenantSlug, code);
        if (user == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid credentials"));
        }

        // Publish audit event OUTSIDE the @Transactional boundary (avoids rollback-only marking).
        // Phase B: bind TenantContext to the user's tenant so AuditEventService's
        // @EventListener (synchronous, same thread) picks it up and attributes
        // the row to the user's tenant rather than falling back to SYSTEM_TENANT_ID.
        // This is a pre-auth endpoint — no TenantContextFilter ran — but we
        // have the user + their tenantId in hand from validateCode.
        log.info("Access code login successful for user {}", user.getId());
        TenantContext.runWithContext(user.getTenantId(), user.getId(), false, () ->
            eventPublisher.publishEvent(
                new AuditEventRecord(user.getId(), user.getId(), AuditEventType.ACCESS_CODE_USED,
                        null, request.getRemoteAddr())));

        // Issue JWTs with mustChangePassword flag
        String accessToken = jwtService.generateAccessTokenWithPasswordChange(user);
        String refreshToken = refreshTokenService.issueFamily(user).token();

        return ResponseEntity.ok(Map.of(
                "accessToken", accessToken,
                "refreshToken", refreshToken,
                "expiresIn", jwtService.getAccessTokenExpirySeconds(),
                "mustChangePassword", true
        ));
    }

    @Operation(
            summary = "Verify TOTP code to complete two-phase login",
            description = "Accepts an mfaToken (from login) and a 6-digit TOTP code or 8-character backup code. "
                    + "On success, issues access and refresh JWTs. Rate limited to 5 attempts per mfaToken. "
                    + "mfaToken is single-use — cannot be replayed after successful verification."
    )
    @PostMapping("/verify-totp")
    public ResponseEntity<?> verifyTotp(@RequestBody Map<String, String> body) {
        String mfaToken = body.get("mfaToken");
        String code = body.get("code");

        if (mfaToken == null || code == null) {
            return ResponseEntity.badRequest().body(new ErrorBody("mfaToken and code are required"));
        }

        // Validate mfaToken
        JwtService.JwtClaims claims;
        try {
            claims = jwtService.validateToken(mfaToken);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid or expired verification token. Please sign in again."));
        }

        if (!"mfa".equals(claims.type())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid verification token."));
        }

        String jti = claims.jti();

        // Check single-use blocklist
        if (jti != null && mfaBlocklist.getIfPresent(jti) != null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Verification token already used. Please sign in again."));
        }

        // Check attempt count (rate limiting: 5 per mfaToken)
        if (jti != null) {
            Integer attempts = mfaAttempts.get(jti, k -> 0);
            if (attempts >= 5) {
                return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                        .body(new ErrorBody("Too many attempts. Please sign in again."));
            }
            mfaAttempts.put(jti, attempts + 1);
        }

        // Find user
        User user = userRepository.findById(claims.userId()).orElse(null);
        if (user == null || !user.isActive() || !user.isTotpEnabled()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid verification token."));
        }

        // Try TOTP code first (Phase A5: tenant-scoped per D38 — MFA verify
        // runs before SecurityContext binding; tenantId comes from the User
        // row we just loaded, not from TenantContext)
        String secret = totpService.decryptSecret(user.getTenantId(), user.getTotpSecretEncrypted());
        boolean codeValid = totpService.verifyCode(secret, code);

        // If TOTP failed, try as backup code
        if (!codeValid && code.length() == 8) {
            try {
                List<String> hashedCodes = objectMapper.readValue(
                        user.getRecoveryCodes(), new TypeReference<>() {});
                int matchIndex = totpService.verifyBackupCode(code, hashedCodes);
                if (matchIndex >= 0) {
                    // Mark as consumed (set to null)
                    hashedCodes.set(matchIndex, null);
                    user.setRecoveryCodes(objectMapper.writeValueAsString(hashedCodes));
                    userRepository.save(user);
                    codeValid = true;
                    log.warn("Backup code used for user {} (index {})", user.getId(), matchIndex);
                }
            } catch (Exception e) {
                log.error("Failed to parse backup codes for user {}", user.getId(), e);
            }
        }

        if (!codeValid) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(new ErrorBody("Invalid code. Please try again."));
        }

        // Success — add mfaToken to blocklist (single-use)
        if (jti != null) {
            mfaBlocklist.put(jti, true);
        }

        // Issue real JWTs
        String accessToken = jwtService.generateAccessToken(user);
        String refreshToken = refreshTokenService.issueFamily(user).token();

        log.info("TOTP verification successful for user {} (tenant {})", user.getId(), user.getTenantId());

        return ResponseEntity.ok(new TokenResponse(accessToken, refreshToken, jwtService.getAccessTokenExpirySeconds()));
    }

    private record ErrorBody(String message) {
    }
}
