package org.fabt.shared.security;

import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Set;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Blocks destructive API operations in the demo environment.
 *
 * Activated by the "demo" Spring profile. When active:
 * - GET/HEAD/OPTIONS always pass through (full read access to all screens)
 * - Allowlisted safe mutations pass through (login, bed search, holds, referrals, availability)
 * - All other POST/PUT/PATCH/DELETE return 403 with demo_restricted error
 *
 * Admin bypass: requests from localhost (SSH tunnel to :8080) or from the Docker
 * bridge network without X-Forwarded-For (SSH tunnel to :8081 via container nginx)
 * are exempt. Public traffic always has X-Forwarded-For set by host nginx/Cloudflare.
 */
@Component
@Profile("demo")
public class DemoGuardFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(DemoGuardFilter.class);

    private static final Set<String> READ_METHODS = Set.of("GET", "HEAD", "OPTIONS");

    /**
     * Safe mutations allowlisted in demo mode. Fail-secure: any endpoint NOT listed
     * here is blocked for non-GET methods. New endpoints are blocked by default.
     */
    private static final List<AllowedMutation> ALLOWED_MUTATIONS = List.of(
            // Authentication
            new AllowedMutation("POST", "/api/v1/auth/login"),
            new AllowedMutation("POST", "/api/v1/auth/refresh"),
            // Logout revokes only the caller's own refresh-token family and always
            // answers 204 (v0.60.0 refresh rotation). Without this entry a public-path
            // sign-out on the demo returned 403 and the family stayed valid (#254).
            new AllowedMutation("POST", "/api/v1/auth/logout"),
            new AllowedMutation("POST", "/api/v1/auth/verify-totp"),
            // TOTP enroll + confirm-enrollment intentionally NOT allowlisted —
            // confirm-totp-enrollment sets totp_enabled=true AND increments
            // token_version, which (a) invalidates all existing JWTs (logging
            // out concurrent demo visitors) and (b) requires every subsequent
            // visitor logging in as the shared seed account to provide a TOTP
            // code only the original enroller has. Effectively an account-
            // hijack vector on the public demo. Removed in v0.40 demoguard
            // threat-model audit (2026-04-16).
            new AllowedMutation("POST", "/api/v1/auth/access-code"),
            // Bed operations
            new AllowedMutation("POST", "/api/v1/queries/beds"),
            // A read: finds a place name in a bundled table. POST keeps the text out of the URL.
            new AllowedMutation("POST", "/api/v1/queries/places"),
            new AllowedMutation("POST", "/api/v1/reservations"),
            new AllowedMutation("PATCH", "/api/v1/reservations/*/confirm"),
            new AllowedMutation("PATCH", "/api/v1/reservations/*/cancel"),
            // DV referrals
            new AllowedMutation("POST", "/api/v1/dv-referrals"),
            new AllowedMutation("PATCH", "/api/v1/dv-referrals/*/accept"),
            new AllowedMutation("PATCH", "/api/v1/dv-referrals/*/reject"),
            // CoC admin escalation queue actions (v0.33.0). Demo visitors
            // can claim a row and release it again to experience the
            // workflow; the 10-min soft-lock auto-expires so state noise
            // is self-healing. Reassign and policy-update are deliberately
            // NOT allowlisted — reassign to SPECIFIC_USER breaks the
            // escalation chain for the next visitor, and policy updates
            // affect all tenants. Both fall through to the fail-secure
            // default and produce friendly block messages.
            new AllowedMutation("POST", "/api/v1/dv-referrals/*/claim"),
            new AllowedMutation("POST", "/api/v1/dv-referrals/*/release"),
            // Coordinator availability update
            new AllowedMutation("PATCH", "/api/v1/shelters/*/availability"),
            // Notifications (read/acted/read-all are safe — they only mark timestamps)
            new AllowedMutation("PATCH", "/api/v1/notifications/*/read"),
            new AllowedMutation("PATCH", "/api/v1/notifications/*/acted"),
            new AllowedMutation("POST", "/api/v1/notifications/read-all"),
            new AllowedMutation("POST", "/api/v1/notifications/mark"),
            // Chat turn telemetry (#257, design D8): the body is two enumerated
            // strings validated against the intent catalogue; it only increments a
            // Micrometer counter. No persistence, no tenant data, nothing to abuse
            // beyond the rate limit the host nginx already applies to /api/.
            new AllowedMutation("POST", "/api/v1/metrics/chat-turn"),
            // Notification link click count (#418): the body is two strings, each
            // limited to a fixed list by the controller; it only increments a
            // counter. Refusing it kept the click metric at zero on the demo site.
            new AllowedMutation("POST", "/api/v1/metrics/notification-deeplink-click")
            // Webhook subscription create/delete intentionally NOT allowlisted —
            // creates a persistent (365-day default expiry) outbound-dial
            // configuration the demo backend will then attempt for every
            // matching domain event. Abuse vectors: outbound-dial amplification,
            // exfiltration via webhook payloads, persistent state pollution
            // visible in the Admin UI to other demo visitors. SafeOutboundUrl-
            // Validator (v0.40) blocks RFC1918/loopback/cloud-metadata but
            // public attacker-chosen URLs would still be accepted. The IT
            // integrator persona who would legitimately use this surface
            // should set up their own dev environment, not the public demo.
            // Removed in v0.40 demoguard threat-model audit (2026-04-16).
    );

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                     FilterChain filterChain) throws ServletException, IOException {

        // Read-only methods always pass
        if (READ_METHODS.contains(request.getMethod())) {
            filterChain.doFilter(request, response);
            return;
        }

        // Admin bypass: two detection mechanisms (Design D2).
        //
        // Primary (via container nginx): X-FABT-Traffic-Source header.
        //   - Container nginx sets this via a map directive based on XFF presence.
        //   - "tunnel" = no incoming XFF (SSH tunnel to :8081, nothing upstream).
        //   - "public" = incoming XFF present (Cloudflare → host nginx → container nginx).
        //   - proxy_set_header REPLACES client-sent values — forgery impossible.
        //   - Security: port 8081 is 127.0.0.1-only, iptables DROP policy blocks external.
        //
        // Fallback (port 8080 direct): IP-chain check.
        //   - Direct curl to :8080 doesn't go through nginx, so no header is set.
        //   - Falls back to checking remoteAddr + XFF are all private/localhost.
        String trafficSource = request.getHeader("X-FABT-Traffic-Source");
        String forwardedFor = request.getHeader("X-Forwarded-For");
        String remoteAddr = request.getRemoteAddr();

        if ("tunnel".equals(trafficSource)) {
            log.info("Demo guard bypassed: tunnel traffic (X-FABT-Traffic-Source=tunnel), remoteAddr={}", remoteAddr);
            filterChain.doFilter(request, response);
            return;
        }

        if (isInternalTraffic(remoteAddr, forwardedFor)) {
            log.info("Demo guard bypassed: internal IP chain, remoteAddr={}, xff={}", remoteAddr, forwardedFor);
            filterChain.doFilter(request, response);
            return;
        }

        // Check if this mutation is allowlisted
        String method = request.getMethod();
        String path = request.getRequestURI();

        for (AllowedMutation allowed : ALLOWED_MUTATIONS) {
            if (allowed.matches(method, path)) {
                filterChain.doFilter(request, response);
                return;
            }
        }

        // Block: not allowlisted, not localhost, not tunnel
        log.info("Demo guard blocked: {} {} from {} (source={})", method, path, remoteAddr, trafficSource);
        response.setStatus(403);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write(
                "{\"error\":\"demo_restricted\","
                + "\"message\":\"" + getBlockMessage(path) + "\","
                + "\"status\":403,"
                + "\"timestamp\":\"" + Instant.now() + "\"}");
    }

    /**
     * Determine if the request is internal (SSH tunnel or Docker-internal) rather than
     * public traffic through Cloudflare. Internal traffic has ONLY private/localhost IPs
     * in the entire request chain (remoteAddr + all X-Forwarded-For entries).
     * Public traffic always has at least one real public IP from Cloudflare.
     */
    private static boolean isInternalTraffic(String remoteAddr, String forwardedFor) {
        if (!isPrivateOrLocalhost(remoteAddr)) return false;
        if (forwardedFor == null || forwardedFor.isBlank()) return true;
        // Check every IP in the X-Forwarded-For chain
        for (String ip : forwardedFor.split(",")) {
            if (!isPrivateOrLocalhost(ip.trim())) return false;
        }
        return true;
    }

    private static boolean isPrivateOrLocalhost(String addr) {
        if (addr == null) return false;
        return addr.equals("127.0.0.1")
                || addr.equals("0:0:0:0:0:0:0:1")
                || addr.equals("::1")
                || isPrivateAddress(addr);
    }

    private static boolean isPrivateAddress(String addr) {
        return addr != null && (
                addr.startsWith("10.") ||
                addr.startsWith("172.16.") || addr.startsWith("172.17.") ||
                addr.startsWith("172.18.") || addr.startsWith("172.19.") ||
                addr.startsWith("172.2") || addr.startsWith("172.3") ||
                addr.startsWith("192.168."));
    }

    private static String getBlockMessage(String path) {
        if (path.equals("/api/v1/auth/enroll-totp") || path.equals("/api/v1/auth/confirm-totp-enrollment")) {
            return "Two-factor enrollment is disabled in the demo environment — would require subsequent visitors to "
                    + "provide a TOTP code only the original enroller has, locking everyone else out of the shared "
                    + "demo accounts.";
        }
        if (path.startsWith("/api/v1/subscriptions")) {
            return "Webhook subscription management is disabled in the demo environment. IT integrators evaluating "
                    + "webhook integration should set up their own dev environment.";
        }
        // bed-maintenance (#101): admin release of holds removes other visitors' holds
        // from the shared demo, so both POSTs stay off the allowlist with a friendly message.
        if (path.matches("/api/v1/admin/bed-holds/.+/release(-all)?")) {
            return "Releasing bed holds is disabled in the demo environment — would remove other visitors' holds.";
        }
        if (path.startsWith("/api/v1/users")) return "User management is disabled in the demo environment.";
        // Manual offline holds have cross-visitor impact (a held bed disappears from
        // other visitors' bed search results), so they are intentionally not allowlisted
        // and surface a friendly message instead of the generic shelter block.
        if (path.matches("/api/v1/shelters/[^/]+/manual-hold")) {
            return "Manual offline holds are disabled in the demo environment — would interfere with other visitors' bed search results.";
        }
        // shelter-activate-deactivate (Issue #108): deactivation/reactivation affect bed search
        // results for all visitors and should be blocked in demo.
        if (path.matches("/api/v1/shelters/[^/]+/deactivate")) {
            return "Shelter deactivation is disabled in the demo environment — would affect other visitors' bed search results.";
        }
        if (path.matches("/api/v1/shelters/[^/]+/reactivate")) {
            return "Shelter reactivation is disabled in the demo environment.";
        }
        if (path.startsWith("/api/v1/shelters")) return "Shelter modification is disabled in the demo environment.";
        if (path.startsWith("/api/v1/auth/password")) return "Password changes are disabled in the demo environment.";
        if (path.startsWith("/api/v1/surge")) return "Surge management is disabled in the demo environment.";
        // transitional-reentry-support task 4.5a (slice 2C): hold-duration
        // endpoint sits under /api/v1/admin/tenants/*/hold-duration. NOT
        // added to ALLOWED_MUTATIONS by design (changing reservation flow
        // config affects every visitor's UX). Friendly per-path message
        // distinguishes this from tenant-management blocks (the next
        // generic /api/v1/tenants branch); without this dedicated branch
        // the operator hits a misleading "Tenant management is disabled"
        // message even though this is reservation config, not lifecycle.
        if (path.matches("/api/v1/admin/tenants/[^/]+/hold-duration")) {
            return "Hold duration changes are disabled in the demo environment — would affect other visitors' reservation flow.";
        }
        // dv-policy-tenant-flag task §4.10: same posture as hold-duration —
        // the endpoint is COC_ADMIN-scoped and changing the flag affects
        // every visitor's view of the demo tenant's DV-shelter inventory
        // (a disable would remove the per-shelter dv_shelter writes from
        // all subsequent demo flows). Friendly per-path message
        // distinguishes this from the generic tenant-management branch.
        if (path.matches("/api/v1/admin/tenants/[^/]+/dv-policy")) {
            return "DV-policy changes are disabled in the demo environment — would affect other visitors' view of DV-shelter operations.";
        }
        // info-email-contact task §3 (warroom round 1 MEDIUM-D1): contact-email
        // is fail-secure-blocked by default (not in ALLOWED_MUTATIONS), but
        // the path doesn't match the generic /api/v1/tenants branch below
        // (it lives under /api/v1/admin/tenants), so without this branch
        // the demo user sees the generic "This operation is disabled" message.
        // Friendly per-path message for parity with hold-duration + dv-policy.
        // Casey N1-round-2: keep the message factual — the surfaced-to-public
        // contact email lands with §7 page-footer edits, so the
        // would-affect-visitors framing is preemptive until that ships.
        if (path.matches("/api/v1/admin/tenants/[^/]+/contact-email")) {
            return "Contact-email changes are disabled in the demo environment.";
        }
        if (path.startsWith("/api/v1/tenants")) return "Tenant management is disabled in the demo environment.";
        if (path.startsWith("/api/v1/import")) return "Data import is disabled in the demo environment.";
        if (path.startsWith("/api/v1/batch")) return "Batch job management is disabled in the demo environment.";
        if (path.startsWith("/api/v1/hmis")) return "HMIS push is disabled in the demo environment.";
        if (path.startsWith("/api/v1/api-keys")) return "API key management is disabled in the demo environment.";
        // coc-admin-escalation friendly messages (v0.33.0). Claim and
        // release ARE allowlisted above — these branches only fire for
        // reassign and the escalation policy editor, which are blocked
        // because they have wider-than-single-row impact (chain breaks
        // for the next visitor; policy applies to all tenants).
        if (path.startsWith("/api/v1/admin/escalation-policy")) {
            return "Escalation policy changes are disabled in the demo environment "
                    + "(they affect all tenants and would disrupt other visitors).";
        }
        if (path.contains("/dv-referrals/") && path.endsWith("/reassign")) {
            return "Reassigning escalated referrals is disabled in the demo environment — "
                    + "this view is read-only for reassign actions. You can still claim "
                    + "and release referrals to experience the queue workflow.";
        }
        return "This operation is disabled in the demo environment.";
    }

    private record AllowedMutation(String method, String pattern) {
        boolean matches(String reqMethod, String reqPath) {
            if (!method.equals(reqMethod)) return false;
            if (!pattern.contains("*")) return pattern.equals(reqPath);
            // Simple wildcard: /api/v1/reservations/*/confirm
            String regex = pattern.replace("*", "[^/]+");
            return reqPath.matches(regex);
        }
    }
}
