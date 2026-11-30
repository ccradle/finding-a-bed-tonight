# Ingress Tenant Binding

**Phase D (demo tier) — 2026-04-22**

## How tenant identity flows through the stack

```
Client ──► Cloudflare ──► host nginx ──► fabt-frontend-nginx ──► Spring backend
                                         (strips headers)         (reads JWT)
```

1. Client sends `Authorization: Bearer <token>`. The JWT payload contains `tenantId`
   (a UUID), signed with the per-tenant key identified by the `kid` header claim
   (Phase A4 enhancement).
2. `fabt-frontend-nginx` (`infra/docker/nginx.conf.template`) strips any client-supplied tenant
   headers (`X-FABT-Tenant-Id`, `X-Scope-OrgID`, `X-Tenant-Id`) before forwarding to
   the backend. This prevents injection of a forged tenant identity.
3. `JwtAuthenticationFilter` validates the JWT signature, extracts `claims.tenantId()`,
   and binds the tenant to `TenantContext` (a Java 25 `ScopedValue`). No HTTP header
   is ever read for tenant resolution.
4. All downstream code (service layer, repository, RLS policies) reads tenant from
   `TenantContext.getTenantId()` — never from request attributes or headers.

## Why nginx cannot forward a JWT-extracted tenant header

Plain `nginx:alpine` (the image used in this project) has no JWT-parsing capability.
JWT extraction at the nginx layer would require either:

- **nginx-plus** with the `ngx_http_auth_jwt_module` (commercial)
- **OpenResty** (nginx + LuaJIT) with `lua-resty-jwt`

Neither is installed. The security boundary is the backend JWT filter; nginx stripping
is defence-in-depth to prevent header injection, not the primary control.

## Phase D posture

| Control | Implementation | Status |
|---|---|---|
| Tenant from JWT (primary) | `JwtAuthenticationFilter:110` — `claims.tenantId()` | ✅ shipped Phase A |
| Per-tenant signing keys | `kid` header claim, cross-validated in `JwtService` | ✅ shipped Phase A4 |
| Controller path guard (D11) | `TenantPathGuard.requireMatchingTenant` on all tenant-scoped controllers | ✅ shipped Phase D (5.1–5.4, 5.9) |
| Nginx header stripping | `proxy_set_header X-FABT-Tenant-Id ""` in all proxy locations | ✅ shipped Phase D (5.6) |

## Regulated-tier upgrade path (Phase F / D4)

For regulated tenants (HIPAA BAA, CJIS) the intended posture is mutual TLS (mTLS)
at the ingress layer so that only authorised intermediaries can present requests to
the backend. This requires:

1. A TLS-terminating reverse proxy (e.g. Caddy with client cert validation, or a cloud
   load balancer with mTLS policy) in front of the current nginx layer.
2. The proxy forwards a verified `X-FABT-Client-Cert-Subject` (or similar) header after
   mTLS handshake — this header is trustworthy because the proxy controls it.
3. The backend `JwtAuthenticationFilter` can optionally validate the cert subject against
   the token's `tenantId` as an additional claim check.

mTLS implementation is deferred to Phase F. The demo tier (Oracle Always Free, single VM)
does not support it. The current architecture is appropriate for demo/pilot use with
non-regulated data.

## Related files

- `infra/docker/nginx.conf.template` — proxy locations with header-stripping directives
- `backend/src/main/java/org/fabt/shared/security/JwtAuthenticationFilter.java` — tenant binding from JWT
- `backend/src/main/java/org/fabt/shared/web/TenantContext.java` — ScopedValue binding
- `e2e/playwright/tests/nginx-tenant-header-stripping.spec.ts` — integration test (nginx-mode only)
- `docs/security/compliance-posture-matrix.md` — regulated-tier upgrade roadmap

## Client address provenance (edge-identity-and-rate-limits, 2026-11)

Every per-client control in the backend (rate-limit buckets, `audit_events.ip_address`,
abuse counters, `ClientIpResolver`) keys on `HttpServletRequest.getRemoteAddr()`. That
value is the true client only because each hop forwards exactly one address and trusts
only its immediate upstream peer:

| Hop | Trusts | Reads | Sends downstream |
|---|---|---|---|
| Host nginx | Cloudflare-published ranges (`set_real_ip_from`, refreshed weekly) | `CF-Connecting-IP` | `X-Real-IP` and `X-Forwarded-For` set to the one recovered address (overwrite, never append); `X-Forwarded-Proto https` |
| Container nginx | the compose subnet (`FABT_NGINX_TRUSTED_PROXY_CIDR`) | `X-Real-IP` | the same two headers, single address; `X-Forwarded-Proto` passed through |
| Tomcat (`RemoteIpValve`) | `FABT_TRUSTED_PROXY_CIDR` (same subnet) | `X-Forwarded-For`, `X-Forwarded-Proto` | `getRemoteAddr()`, `isSecure()` |

Accepted properties, written down so nobody "fixes" them later:

- `audit_events.ip_address` rows written **before** this change deployed hold a
  Cloudflare edge address, not the client (host nginx had no realip configuration).
  Rows after the deploy date recorded in the release runbook hold the client.
- Any peer inside the trusted compose subnet (the host, the backend container, a future
  sidecar) can assert `X-Real-IP` toward the container nginx. Services joining that
  network are reviewed for it.
- Platform operators on the SSH tunnel (host loopback → container) arrive with no
  `X-Forwarded-For`; `DemoGuardFilter` keeps treating that as the tunnel, and a tunnel
  user could forge `X-Real-IP`. Tunnel logins are therefore excluded from per-address
  audit conclusions.
- The backend never reads `X-Real-IP` or `X-Forwarded-For` for identity. `DemoGuardFilter`
  tests only for the header's presence (traffic-source fallback) and is the documented
  exception. `ProxyTrustStartupLogger` prints the effective trusted CIDR and whether the
  valve is installed at every startup.
