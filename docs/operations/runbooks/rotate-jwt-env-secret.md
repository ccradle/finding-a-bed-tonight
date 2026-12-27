# `FABT_JWT_SECRET` env rotation runbook (legacy no-kid JWT path)

**Version:** v1.0 (2026-11-28 — authored with `scripts/rotate-env-secret.sh` and rehearsal Step 8.10; issue #199)
**Scope:** Replace the `FABT_JWT_SECRET` value in `~/fabt-secrets/.env.prod` and recreate the backend. This value signs/validates **only legacy tokens without a `kid` header**. Every prod token type (access, refresh, SSE) carries a `kid` and is signed with a per-tenant HKDF key derived from the master KEK, so this rotation is **invisible to live sessions** — and the drill proves it each time. **Out of scope:** rotating the per-tenant signing keys themselves (that is master-KEK rotation, #200, with generation-aware derivation per #210); `POSTGRES_PASSWORD`.
**Why rotate at all:** the value was echoed into an operator session log on 2026-05-05; it is the last exposed value with a same-day rotation path. It must also keep satisfying `JwtService`'s startup checks (non-blank, ≥32 chars, not the dev default) because the legacy validator stays compiled in.
**Plan reference:** `secret-rotation-plan.md` §0, §4 #4 (correction 2026-11-28), §6.4 (Step 8.10), §11 MC-C1/C2. **Shape donor:** `rotate-db-passwords.md`. **Template:** [`_template.md`](_template.md)

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Authorization (plan §0) | Green `make rehearse-deploy` **with Step 8.10** ≤72 h old. |
| Blast radius | Backend recreate only (~20 s host-nginx 502). Live tokens unaffected (kid path). The only thing a wrong value could break is backend **startup** (JwtService rejects blank/short/default values) — caught by §4 health in <60 s, rolled back by `--restore-from`. |
| Rollback | `rotate-env-secret.sh --restore-from <backup>` then recreate. Exercised by Step 8.10 on every rehearsal. |
| Abort | §1 fails → postpone. Script non-zero → it restored the file; read the error. §4 health not UP in 90 s → §5. |

---

## §1 Pre-flight

- [ ] **Rehearsal freshness** — newest `/tmp/deploy-rehearsal-*` with `Step 8.10: ... PASSED` ≤72 h old → `rehearsal_run_id=________`; `git rev-parse origin/main:scripts/deploy-rehearsal.sh` → `rehearsal_script_sha=________`.
- [ ] **Script on the VM** — `~/fabt-ops/rotate-env-secret.sh` sha256 equals `sha256sum scripts/rotate-env-secret.sh` on main (copy via scp; VM checkout stays on the deployed tag).
- [ ] **Legacy path is unused on prod** (the precondition that makes this safe):
  ```bash
  # tokens carry a kid (decode the header of a fresh login; header is public, not a secret)
  curl -s -H 'Content-Type: application/json' -d '{"tenantSlug":"dev-coc-east","email":"<seed coordinator>","password":"<demo seed pw>"}' https://findabed.org/api/v1/auth/login \
    | jq -r '.accessToken,.refreshToken' | cut -d. -f1 | while read h; do echo "$h" | tr '_-' '/+' | awk '{l=length($0);p=(4-l%4)%4;printf "%s",$0;for(i=0;i<p;i++)printf "="}' | base64 -d; echo; done
  # expect: both headers show "kid"
  # legacy-validate counter absent within Prometheus retention (on the VM):
  curl -s "http://localhost:9090/api/v1/series?match[]=fabt_security_legacy_jwt_validate_count_total&start=$(date -u -d '-30 days' +%s)&end=$(date -u +%s)" | python3 -c 'import sys,json;print("legacy series:",len(json.load(sys.stdin)["data"]))'   # expect 0
  ```
- [ ] **Env-file shape** — `grep -cE '^[[:space:]]*FABT_JWT_SECRET=' ~/fabt-secrets/.env.prod` → 1; trailing-space lint clean.
- [ ] Backend UP; no deploy in flight; SSH works.

---

## §2 Snapshot

```bash
echo "=== $(date -u +%Y-%m-%dT%H:%M:%SZ) pre-rotation ==="; stat -c '%n %U:%G %a %y' ~/fabt-secrets/.env.prod
docker inspect fabt-backend --format '{{.Id}} {{.State.StartedAt}}' | cut -c1-12,65-
ls -la ~/fabt-secrets/ | grep -cE '\.pre-|\.bak'      # expect 0
```

- [ ] Mint and keep a **pre-rotation access token** on the laptop (seed demo user); it is the §4 proof that sessions survive. (A token is a credential — keep it in a shell variable, do not paste it anywhere.)

---

## §3 Rotate

```bash
unset HISTFILE; set +o history; trap 'history -c' EXIT             # plan MC-C2
~/fabt-ops/rotate-env-secret.sh --var FABT_JWT_SECRET --env-file ~/fabt-secrets/.env.prod --length 64
```

Expected lines: `backup=.env.prod.pre-fabt_jwt_secret-<ts>`, `current value len=…`, `exactly 1 line changed; names unchanged: yes (new len=64 …)`, `trailing-space lint ok`, `DONE`, rollback command. Record `backup_path`.

### §3.3 Recreate backend + frontend (full chain; compose-precedence guard first)

```bash
unset FABT_JWT_SECRET FABT_DB_APP_PASSWORD FABT_DB_OWNER_PASSWORD FABT_ENCRYPTION_KEY
env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'                       # expect 0
cd ~/finding-a-bed-tonight && docker compose \
    -f docker-compose.yml -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml --env-file ~/fabt-secrets/.env.prod --profile alerting \
    up -d --force-recreate backend frontend
until curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"'; do sleep 3; done; echo "backend is UP"
```

---

## §4 Verify

- [ ] Backend UP ≤90 s; `docker logs --since 3m fabt-backend 2>&1 | grep -ciE 'FABT_JWT_SECRET|IllegalState'` → 0.
- [ ] **Pre-rotation token still validates** (from the laptop): `curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $PRE_TOKEN" https://findabed.org/api/v1/shelters` → 200.
- [ ] **New login works**; its refresh token works: `POST /api/v1/auth/refresh` → 200.
- [ ] Legacy counter still absent: `curl -s http://localhost:9091/actuator/prometheus | grep -c legacy_jwt_validate` → 0.
- [ ] Record `smoke_clean_at`.

---

## §5 Rollback

Backend fails to start (JwtService rejects the value) or anything else: `~/fabt-ops/rotate-env-secret.sh --var FABT_JWT_SECRET --env-file ~/fabt-secrets/.env.prod --restore-from ~/fabt-secrets/.env.prod.pre-fabt_jwt_secret-<ts>`, clear exports, re-run §3.3. Sessions are unaffected either way.

---

## §6 Record

Ledger entry (`secret_id` `FABT_JWT_SECRET`, tier 0, `next_due` +90 d, notes = script output lines). Shred the backup once §4 passed (same session is fine): `shred -u -n 3 ~/fabt-secrets/.env.prod.pre-fabt_jwt_secret-<ts>`; set `backup_destroyed_at`. `history -c`. Update live-status + resume memories.

---

## §7–§8 Follow-ups

- Removing the legacy path entirely (and with it this env var) is the clean end state once the Phase A4 cutover window is formally closed; until then the value must exist and pass startup checks.
- Real per-tenant signing-key rotation: #210 then #200.

## §9 Provenance & execution history

- Code-verified 2026-11-28: `JwtService` uses the env secret only in `hmacSha256` for legacy v0 tokens; `validateToken` branches on the `kid` header; `KeyDerivationService.deriveJwtSigningKey(tenantId)` derives from the master KEK without generation. Prod access + refresh tokens decoded (headers only) carry `kid`; `tenant_key_material` has 3 tenants × generation 1; no legacy-validate series in Prometheus retention.

### Run #1 — 2026-11-28 22:39Z–22:41Z (v1.0)
- Authorized by `REHEARSAL PASS 20261128-171227` (Step 8.10 green on its first run; 1.5 h old). Script staged at `~/fabt-ops/rotate-env-secret.sh` (sha256 `1f5b9692be552bfd` = main@`a177dd4`).
- Pre-flight: 1 env line; lint ok; 0 legacy-validate series in 30 d; counter not exported; access + refresh headers carry `kid`; 0 shell exports.
- §2 pre-rotation token minted into a shell variable (200 before). §3 rotate: len 88 → 64, 1 line changed. §3.3 recreate 22:39:43Z, 0 exported vars, backend UP 22:40:01Z (**18 s**).
- §4: 0 startup errors; **pre-rotation token 200 after recreate**; new login 200; refresh 200; legacy counter absent; version 0.57.5 unchanged. `smoke_clean_at` **22:40:02Z**.
- §6: backup shredded 22:40:32Z; ledger entry CLOSED. 0 credential-bearing files in `~/fabt-secrets/`.
- Active alert during the run: `FabtPhaseCCacheHitRateCollapse` (known false positive, #201).
