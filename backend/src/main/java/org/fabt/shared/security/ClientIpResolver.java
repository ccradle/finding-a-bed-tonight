package org.fabt.shared.security;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Client IP resolution: the servlet container's remote address, nothing else.
 *
 * <p>Since OpenSpec change {@code edge-identity-and-rate-limits} the true client
 * address is recovered hop by hop: host nginx restores it from
 * {@code CF-Connecting-IP} (Cloudflare ranges only), the container nginx trusts
 * {@code X-Real-IP} only from the compose network, and Tomcat's
 * {@code RemoteIpValve} (configured in {@code application.yml} under
 * {@code server.tomcat.remoteip}, trusting only {@code FABT_TRUSTED_PROXY_CIDR})
 * rewrites {@link HttpServletRequest#getRemoteAddr()} from the single-address
 * {@code X-Forwarded-For} the container sends. So {@code getRemoteAddr()} is the
 * client, and reading {@code X-Real-IP} here again would mean trusting a header
 * from any peer, including a direct hit on the backend port.</p>
 *
 * <p>Before that change this class returned {@code X-Real-IP} when present. On
 * production that value was a Cloudflare edge address, so audit rows and
 * per-IP limiters keyed on Cloudflare points of presence rather than clients;
 * see the change's design.md (Context) for the verification.</p>
 *
 * <p>Call sites: {@code ReferralTokenController}, {@code ApiKeyAuthenticationFilter}
 * (F23 folded here), the DV referral bucket4j keys in {@code application.yml}.
 * Keep using this helper rather than inlining {@code getRemoteAddr()} so a
 * future change in the trust chain has one place to land.</p>
 */
public final class ClientIpResolver {

    private ClientIpResolver() {
        // utility
    }

    public static String resolve(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        String addr = request.getRemoteAddr();
        return addr != null ? addr : "unknown";
    }
}
