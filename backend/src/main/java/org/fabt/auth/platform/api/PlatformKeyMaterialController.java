package org.fabt.auth.platform.api;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.fabt.auth.platform.PlatformAdminOnly;
import org.fabt.auth.platform.PlatformKeyRotationService;
import org.fabt.shared.audit.AuditEventType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Rotation of the key that signs platform-operator tokens (#215).
 *
 * <p>Platform operator only: an MFA-verified platform token, the
 * justification header, an access-log row and an audit event, all through
 * {@link PlatformAdminOnly}. Nothing here returns or logs key material.
 */
@RestController
@RequestMapping("/api/v1/platform/key-material")
@Tag(name = "Platform key material")
public class PlatformKeyMaterialController {

    private static final Logger log = LoggerFactory.getLogger(PlatformKeyMaterialController.class);

    private final PlatformKeyRotationService rotationService;

    public PlatformKeyMaterialController(PlatformKeyRotationService rotationService) {
        this.rotationService = rotationService;
    }

    /** Optional request body. {@code immediate} defaults to false. */
    public record RotateRequest(Boolean immediate) {
    }

    @Operation(
            summary = "Rotate the platform token signing key (PLATFORM_OPERATOR + MFA + justification header)",
            description = "Makes a newly derived key the active generation and retires the current one, in one "
                    + "transaction. Tokens signed by the retired key are accepted for up to 15 minutes (the token "
                    + "lifetime), so a routine rotation does not sign the operator out. With {\"immediate\": true} "
                    + "the retired key is refused at once, including the caller's own token: sign in again. "
                    + "Returns 200 with the old and new generation, the new kid and the end of the acceptance "
                    + "window. Returns 409 if another rotation ran at the same moment. Audited twice: "
                    + "PLATFORM_SIGNING_KEY_ROTATION_REQUESTED before the action, with the justification, and "
                    + "PLATFORM_SIGNING_KEY_ROTATED with the outcome. Never returns key material.")
    @PostMapping("/rotate")
    @PreAuthorize("hasRole('PLATFORM_OPERATOR')")
    @PlatformAdminOnly(
            reason = "Rotation of the platform token signing key — changes what every platform-operator token is verified against; platform authority required",
            emits = AuditEventType.PLATFORM_SIGNING_KEY_ROTATION_REQUESTED)
    public ResponseEntity<Map<String, Object>> rotate(@RequestBody(required = false) RotateRequest request,
                                                      Authentication auth) {
        boolean immediate = request != null && Boolean.TRUE.equals(request.immediate());
        PlatformKeyRotationService.RotationResult result;
        try {
            result = rotationService.rotate(immediate, actorOrNull(auth));
        } catch (ConcurrencyFailureException | DuplicateKeyException e) {
            log.warn("Platform signing key rotation lost a race with another rotation: {}", e.getClass().getSimpleName());
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "error", "rotation_conflict",
                    "message", "Another rotation ran at the same moment. Nothing was changed by this request.",
                    "status", 409));
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", "rotated");
        body.put("oldGeneration", result.oldGeneration());
        body.put("newGeneration", result.newGeneration());
        body.put("newKid", result.newKid());
        body.put("immediate", result.immediate());
        body.put("acceptOldUntil", result.acceptOldUntil().toString());
        body.put("note", result.immediate()
                ? "Tokens signed by the previous generation are refused from now on, including the one used for this request. Sign in again."
                : "Tokens signed by the previous generation are accepted until acceptOldUntil at the latest.");
        return ResponseEntity.ok(body);
    }

    private static UUID actorOrNull(Authentication auth) {
        if (auth == null || auth.getName() == null) {
            return null;
        }
        try {
            return UUID.fromString(auth.getName());
        } catch (IllegalArgumentException notAUuid) {
            return null;
        }
    }
}
