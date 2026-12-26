# HotZone / Tarif Hotspot — Project Overview

> Living document. **Update this file after every meaningful code, config, doc, or deploy change.**
> Last updated: 2026-09-30 (`35cbde2` purchase auto-apply + fail-closed plan QoS; verified end-to-end on router).

---

## What it is

Voucher-based WiFi captive portal for a Bangladesh hotspot (**Tarif Hotspot** / **HotZone**). Guests pick a plan, pay (demo bKash/Nagad), get a code, redeem it on the captive splash; an OpenWrt router enforces time/bandwidth via NoDogSplash + tc.

| | |
|---|---|
| **Repo** | `MeTariqul/HotZone_Wifi` · branch `main` |
| **Root** | `/run/media/tariqul/T@rif/Project/HotZone` |
| **App** | Next.js 16.3.5 (App Router, `proxy.ts` middleware), React 19.2.8, TypeScript 5 strict, Tailwind 4 |
| **DB** | Neon serverless Postgres (`@neondatabase/serverless`) — schema in `initDb()` |
| **Host** | Vercel → `https://hotzone-delta.vercel.app` |
| **Router** | OpenWrt + NoDogSplash 5.0.2 + busybox ash daemon/CGI (`webapp/openwrt/`) |
| **Money** | Prices in BDT (৳); checkout is demo mode, not a live gateway |

---

## Layout

```
HotZone/
├── README.md              # stub ("# HotZone_Wifi")
├── PROJECT_OVERVIEW.md    # this file — keep in sync
├── AGENTS.md              # agent rules (incl. auto-update this overview)
├── WATERFALL.md           # UI/feature overhaul plan (phases 0–4)
└── webapp/                # entire application
    ├── src/
    │   ├── proxy.ts       # Next 16 middleware (API auth)
    │   ├── app/           # pages + API routes
    │   ├── components/    # ui.tsx design-system primitives
    │   └── lib/           # db, auth, router client
    ├── openwrt/           # router scripts, LuCI, NDS helper, install docs
    ├── data/              # legacy SQLite (gitignored, unused)
    └── package.json
```

No `docs/`, tests, CI, or LICENSE yet. `webapp/scripts/` is empty.

---

## Architecture (inverted control plane)

Router never needs inbound reachability from the internet.

```
Guest ──► NDS splash ──► /splash (Vercel) ──► /api/vouchers/verify
                │                                      │
                │ success                              │ fail / queue
                ▼                                      ▼
        direct CGI authorize              POST /api/vouchers/authorize
        (router LAN only)                 → router_commands queue

hotspot-sync-daemon (router, every ~2s; vouchers pull every 30s)
  POST /api/router/sync  +x-api-key
  body: router_id, label, location, status, clients, active, acks
  ← commands[]: kick | block | unblock | authorize | qos
  acks flushed immediately after running commands (done ≈ 5s)

Admin /admin ──► reads router_snapshots + queues commands (no LAN path)
  Router tab auto-refreshes every 2s via `action=status,clients,active` (one request)
  Routers tab auto-refreshes every 3s
```

**Staleness:** `STALE_SECONDS = 10`, `ROUTER_ONLINE_SECONDS = 30` (`webapp/src/app/api/router/route.ts`, `webapp/src/lib/db.ts`).

**Device identity:** httpOnly cookie `hz_device` (UUID, 365d) issued on `/api/vouchers/verify`; bound on `/api/vouchers/authorize` → `devices` + first redeem sets `vouchers.used/device_id/used_by_mac`. Verify allows re-redeem (`reused: true`) so expired sessions can reuse the code.

---

## Routes

### Pages

| Path | File | Notes |
|------|------|--------|
| `/` | `src/app/page.tsx` | Public plan catalog (Admin link **removed** 2026-09-23); design-system restyle |
| `/pay` | `src/app/pay/page.tsx` | Checkout; demo bKash/Nagad |
| `/success` | `src/app/success/page.tsx` | Shows issued voucher; copy/print |
| `/splash` | `src/app/splash/page.tsx` | Captive portal redeem (dark design system) |
| `/admin` | `src/app/admin/page.tsx` | Password login; tabs: vouchers, generate, discounts, routers, live, audit |
| `/analytics` | `src/app/analytics/page.tsx` | Server analytics: redemption, plan mix, revenue |

### API

**Public** (allowlist in `src/proxy.ts`):  
`/api/plans`, `/api/payments`, `/api/vouchers/verify|sync|generate|authorize`, `/api/auth/login|logout|check`, `/api/discount-codes/validate`, `/api/router/sync`.

**Session-protected** (`PROTECTED_PREFIXES = /api/vouchers, /api/router, /api/admin`):  
`/api/vouchers` (list), `/api/router` (snapshot read + enqueue), `/api/admin/*` (vouchers, discount-codes, routers, **export/vouchers CSV**, **audit**).

**Auth layers**

1. `ADMIN_PASSWORD` → HMAC session cookie (`admin_session`, 24h) — `src/lib/auth.ts`
2. `SYNC_API_KEY` → `x-api-key` on router sync — fail closed, no hardcoded fallback
3. `ROUTER_SECRET` → Bearer to local CGI (`/etc/hotspot.secret`) — fail closed

---

## Database (Neon)

Schema created/migrated lazily in `initDb()` (`webapp/src/lib/db.ts`). Tables:

| Table | Role |
|-------|------|
| `plans` | Seeded: trial (free 30m), hourly ৳20, daily ৳50, weekly ৳200, monthly ৳500 |
| `vouchers` | `T-XXXX-XXXX`; `source`, `note`; used flags |
| `payments` | uuid; `discount_code`, `original_amount_bdt` |
| `discount_codes` | percent/fixed/free |
| `routers` | id (UUID), label, location, registered_at, last_seen_at |
| `router_snapshots` | PK `(router_id, kind)` — kinds `status`\|`clients`\|`active` |
| `router_commands` | queue; 60s stale reclaim; `router_id` nullable (legacy `''`) |
| `audit_logs` | Admin mutations: generate, discount, router meta, device commands |
| `devices` | Stable guest `device_id` (cookie `hz_device`); last MAC/IP, redeem_count |
| `vouchers.device_id` | Set on first authorize (analytics/device binding) |

Legacy SQLite at `webapp/data/hotspot.db` is **unused**.

**Multi-router:** daemon self-registers UUID → `uci get hotspot.main.router_id`.  
`resolveRouterId()`: explicit → sole/most-recent registered → `''` sentinel.  
CGI clients format: `mac|ip|hostname|connected_at|dl_kbps|ul_kbps` (comma-separated).

---

## OpenWrt / router

| Repo file | Deploy to | Purpose |
|-----------|-----------|---------|
| `openwrt/hotspot-sync-daemon` | `/usr/bin/hotspot-sync-daemon` | Poll sync + push status + run commands |
| `openwrt/hotspot-sync.init` | `/etc/init.d/hotspot-sync` | procd, respawn, `START=99` |
| `openwrt/www-cgi/hotspot` (755) | `/www/cgi-bin/hotspot` | status/clients/active/kick/block/unblock/authorize/qos |
| `openwrt/hotspot-voucher.sh` | `/usr/bin/hotspot-voucher` | verify/apply/sync/cleanup + QoS |
| `openwrt/hotspot.config` | `/etc/config/hotspot` | UCI: api_base, api_key, intervals, router_id |
| `openwrt/hotspot.lua` + `luci/template/...` | LuCI | Local splash/login |
| `openwrt/setup-walled-garden.sh` | run as root on router | NDS preauth + IPv6 block + fw4 cleanup |
| `openwrt/nodogsplash/splash.html` | `/etc/nodogsplash/htdocs/splash.html` | Captive splash: HotZone design, live plans, buy link with `$clientip/$clientmac` |
| `openwrt/nodogsplash/binauth.sh` | `/etc/nodogsplash/binauth.sh` | Voucher validation → calls CGI `authorize` so NDS logins get plan QoS |

**Live router (as of last session):** `root@192.168.1.1`  
- `router_id` = `fe94cb2c-b777-41f6-999f-9f4e9a44c840`  
- Label/location set from admin: **Main AP** / **Lobby**  
- CGI status/clients/active verified with Bearer secret  
- Daemon enabled via `S99hotspot-sync`  
- Deploy pattern: `cat file | ssh root@… 'cat > dest && chmod …'` (busybox, no scp)

**Voucher log** (`/tmp/voucher_active.log`):  
`code mac ip started duration download upload` — IP is field **3**.

**Walled garden:** DNS 53 + Vercel edge `64.29.17.{3,67,131,195}`, `216.198.79.{3,67,131,195}`, `76.76.21.112` × 80/443. Do **not** open LAN→WAN 443/53 via fw4 (bypasses portal).

---

## Environment (`webapp/.env.example`)

| Var | Use |
|-----|-----|
| `DATABASE_URL` | Neon Postgres |
| `ADMIN_PASSWORD` | `/admin` login |
| `SYNC_API_KEY` | Router `x-api-key` (matches UCI `hotspot.main.api_key`) |
| `ROUTER_URL` | Optional direct LAN calls (empty on Vercel) |
| `ROUTER_SECRET` | Bearer splash↔CGI / daemon↔CGI |

Never commit real `.env`. Rotate Neon token / admin password / sync key if leaked.

---

## Commands

```bash
# App (from webapp/)
npm run dev          # Next dev
npm run build
npm run lint         # eslint
npx tsc --noEmit     # typecheck
npm test             # unit tests (tests/*.test.ts)

# Router
ssh root@192.168.1.1
/etc/init.d/hotspot-sync restart
tail -f /var/log/hotspot.log
REQUEST_METHOD=GET QUERY_STRING=status HTTP_AUTHORIZATION="Bearer $SEC" sh /www/cgi-bin/hotspot
```

**Verification before claiming a change works:** `npx tsc --noEmit` && `npm run lint` && `npm test` (from `webapp/`).

---

## Git / history

- Style: Conventional Commits — `feat:`, `fix:`, `docs:`, `chore:` (optional scope e.g. `fix(cgi): …`)
- Recent: design system + admin features (`a6cbfc0`), docs (`5e80f71`), multi-router + per-device speed (`d069c39`), CGI ARP/status fixes (`e735fb0`, `3d3bc31`), walled-garden docs (`8bfd430`)
- Do not commit unless explicitly asked; never commit secrets

---

## Current state (2026-09-23)

| Item | Status |
|------|--------|
| Multi-router + Routers tab | Working; one live router registered & online |
| Per-device speed / ban / kick UI | Implemented; CGI qos uses `tc class change` |
| Plan QoS enforcement | **Fail-closed**: per-IP HTB class on br-lan (download) + WAN `eth0.2` (upload), default class `1:10` = 8kbit both devices; applied by CGI `authorize` (queue) and binauth (NDS login); verified e2e 2026-09-30 |
| Purchase auto-apply | `/success` auto-copies code + auto-authorizes when portal `ip` present; NDS buy link passes `$clientip/$clientmac` through `/`→`/pay`→`/success`→`/splash?auto=1` |
| Public home Admin link | **Removed** (uncommitted until user commits) |
| Design system | Shared `src/components/ui.tsx` + tokens in `globals.css`; Plus Jakarta Sans / JetBrains Mono |
| Guest pages | Restyled (`/`, `/pay`, `/success`, `/splash`) |
| Admin | Search/status filter, CSV export, Audit tab, Live tab |
| Analytics | `/analytics` server page |
| Typecheck / lint | Clean (`npx tsc --noEmit` && `npm run lint`); `npm run build` also clean |
| Tests / CI | `npm test` (6 unit tests: device id, voucher code); smoke tests 2026-09-30 (verify cookie → authorize → redeem row); no CI yet |
| Root README | Stub |
| Git / deploy | `a6cbfc0` + fix `bf87a35` on `origin/main` (push as **MeTariqul**) → Vercel live |

### Open / known gaps

- No CI (unit tests exist: `npm test`)
- Payment gateway is demo-only
- `hotspot-voucher.sh` hardcodes production `api_base`
- Legacy snapshots under router_id `''` remain in DB (harmless)
- Clock skew can make `age_seconds` slightly negative (still counts as online)
- Fixed 2026-09-30: `initDb` concurrent cold start (`42P16`) + `name[]` cast; **vouchers were never marked used** (now on authorize)
- Fixed 2026-09-30: authorize queued commands with `router_id = NULL` → never claimed by daemon (now `resolveRouterId()`); ifb/mirred unavailable on router — shaping moved to br-lan egress (dl) + WAN egress (ul)

---

## Change log (overview)

| Date | Change |
|------|--------|
| 2026-09-30 | `35cbde2` pushed: purchase auto-apply (success auto-copy/auto-authorize, splash `?auto=1`, portal ip/mac passthrough) + plan-authoritative authorize (`resolveRouterId` fix — queue was never claimed with NULL router_id) + fail-closed router QoS (br-lan dl / WAN ul per-IP classes, tiny default `1:10`, binauth→CGI authorize, splash buy link `$clientip/$clientmac`); dead legacy cron `sync-vouchers.sh` disabled |
| 2026-09-30 | `ddbaa0d` pushed: NDS splash restyled to HotZone (live `/api/plans` + CORS); LuCI at `:8080/cgi-bin/luci` & `https://` (`users_to_router` + `uhttpd.portal.lua_prefix`); admin **Router admin** link + `routers.admin_url` |
| 2026-09-30 | `c74dc72` pushed: real-time sync — 2s heartbeat, CRLF CGI fix, immediate ack flush, multi-snapshot GET, admin 2s live refresh; deployed to router |
| 2026-09-30 | `16d5cd3` pushed: device identity cookie `hz_device`, first-redeem tracking, `npm test` |
| 2026-09-30 | Device identity cookie `hz_device`, first-redeem marking, `npm test` unit suite |
| 2026-09-30 | `bf87a35` pushed (MeTariqul): fix `initDb` race + idempotent PK migration; smoke tests pass |
| 2026-09-30 | Smoke tests; found/fixed `initDb` cold-start `42P16` + `name[]` cast |
| 2026-09-23 | `a6cbfc0` + `5e80f71` pushed & verified live on Vercel |
| 2026-09-23 | `a6cbfc0` pushed: design system, splash restyle, admin search/export/audit, `/analytics` |
| 2026-09-23 | Waterfall overhaul: design system, splash restyle, admin search/export/audit, `/analytics` page |
| 2026-09-23 | Initial overview created; Admin link removed from public `/` |
| 2026-09-23 | Multi-router deployed to live router; CGI ARP + voucher-log field fixes |
| 2026-09-22→23 | Neon migration, inverted control plane, admin auth, splash, NDS walled garden |
- 2026-12-26: Paid orders stay pending until approved (Admin → Payments; buyer enters phone and transaction ID).
  Voucher codes are `ID@token`; one voucher works on one device, time counts from first use, admin can reset the
  device. Optional per-voucher WPA2 passwords (`openwrt/hotspot-passwords.sh`, `/api/router/passwords`).
  Splash no longer handles the router secret; `/analytics` needs the admin login. Router parts untested on hardware.
- 2026-12-26: Login page plan cards link to checkout; purchases are tied to the buying device and the router
  connects subscribers by itself (`openwrt/hotspot-autologin.sh`, `/api/router/subscriptions`). Customers check
  their plan at `/account`. Admin "kick" now uses `ndsctl deauth`. Router parts untested on hardware.

