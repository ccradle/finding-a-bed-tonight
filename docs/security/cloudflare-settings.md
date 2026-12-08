# Cloudflare zone settings for findabed.org

Record of the Cloudflare configuration the deployment depends on, so nobody changes a
setting without knowing what it holds up. Introduced by OpenSpec change
`edge-identity-and-rate-limits` (2026-11). Values marked **operator confirms** cannot be
read from the VM and are checked in the dashboard at each deploy that touches ingress.

## Plan and features in use

| Feature | Value | Why it matters |
|---|---|---|
| Plan | Free | One rate-limiting rule (per-IP, 10 s window, path match only); no header- or JWT-keyed rules; Bot Fight Mode cannot be scoped. Targeted brute-force protection therefore lives in the backend (`auth-brute-force-and-refresh-rotation`). |
| Proxy status of the `A`/`AAAA` record | **Proxied (orange cloud); must stay proxied** | The host firewall admits 80/443 only from Cloudflare ranges, and certificate renewal (certbot, HTTP-01 through the nginx plugin) reaches the origin only through Cloudflare. Switching the record to DNS-only for "debugging" takes the site down AND breaks renewal silently until the certificate expires. |
| SSL/TLS mode | **Full (strict)** (operator confirmed 2026-12-08) | Authenticated Origin Pulls applies to TLS only; in modes where Cloudflare may connect over HTTP, port 80 at the origin would be an AOP bypass. Host nginx port 80 is a bare redirect with no `proxy_pass` as a second guard. |
| Always Use HTTPS | **On** (confirmed 2026-12-08: plain HTTP gets 301 at the edge) | Same reason: Cloudflare never connects to the origin over 80. |
| Authenticated Origin Pulls | **On since 2026-12-08, Cloudflare's shared certificate ("global")** — decision Q3; own CA deferred | Proves the connection came from Cloudflare's network (not merely from a Cloudflare IP range). Host nginx: `ssl_client_certificate /etc/nginx/certs/cloudflare-origin-pull-ca.pem` + `ssl_verify_client on`. Dashboard trap: "zone-level" means a certificate *you* upload; with none uploaded the origin sees no certificate. |
| Origin-pull CA expiry | **2029-11-01** (Cloudflare's CA; `openssl x509 -enddate` on the installed file) | Cloudflare publishes a successor before expiry; re-download to `/etc/nginx/certs/` and reload. No private key is held by us. |
| Rate-limiting rule (the single free one) | Intended target: `POST /api/v1/auth/login`, block | Volumetric cover for the login path at the edge. Counting only failures and escalation need Business; the backend does the per-account work. |
| Bot Fight Mode | _operator confirms_ | Keep on only if it does not challenge API or mobile clients; it cannot be exempted on Free. |
| Email Address Obfuscation | On | Secondary defence for `info-email-contact`; see `reference_cloudflare_email_obfuscation_dependency` in the ops notes. Never silently disable. |
| Rocket Loader / response buffering on the SSE path | Off | The SSE stream relies on `X-Accel-Buffering: no` and unbuffered proxying. |

## IP ranges

Host nginx trusts `CF-Connecting-IP` only from the ranges in `/etc/nginx/conf.d/cloudflare-realip.conf`,
and ufw admits 80/443 only from the same set. Both are regenerated weekly by
`fabt-cloudflare-ranges.timer` running `scripts/ops/refresh-cloudflare-ranges.sh`, which
refuses empty, unparseable or sharply shrunken lists and validates with `nginx -t` before
installing. The include's first lines carry the fetch date and range count; compare with
<https://www.cloudflare.com/ips/> when in doubt. A refresh failure posts to ntfy.

## Open decision (design Q5)

Certificate renewal depends on the ingress path. Moving certbot to DNS-01 with a scoped
Cloudflare API token (or to a Cloudflare Origin CA certificate) removes that dependency.
Recommended; not blocking.
