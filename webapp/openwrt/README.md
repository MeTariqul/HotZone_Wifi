# OpenWrt Hotspot Voucher Integration

## Overview
This integrates your OpenWrt router with the HotZone web app voucher system.

## Files

| File | Destination | Purpose |
|------|-------------|---------|
| `hotspot-voucher.sh` | `/usr/bin/hotspot-voucher` | Main voucher verification & QoS script |
| `hotspot.config` | `/etc/config/hotspot` | UCI configuration |
| `hotspot.lua` | `/usr/lib/lua/luci/controller/hotspot.lua` | LuCI controller for splash page |
| `splash.htm` | `/usr/lib/lua/luci/view/hotspot/splash.htm` | Splash page template |
| `hotspot-sync-daemon` | `/usr/bin/hotspot-sync-daemon` | Background voucher sync service |
| `hotspot-sync.init` | `/etc/init.d/hotspot-sync` | Init script for sync daemon |

## Installation

```bash
# 1. Copy files
scp openwrt/* root@router:/tmp/

# 2. On router, install
ssh root@router << 'EOF'
# Main script
mv /tmp/hotspot-voucher.sh /usr/bin/hotspot-voucher
chmod +x /usr/bin/hotspot-voucher

# UCI config
mv /tmp/hotspot.config /etc/config/hotspot

# LuCI controller
mkdir -p /usr/lib/lua/luci/controller
mv /tmp/hotspot.lua /usr/lib/lua/luci/controller/hotspot.lua

# Splash page template
mkdir -p /usr/lib/lua/luci/view/hotspot
mv /tmp/splash.htm /usr/lib/lua/luci/view/hotspot/splash.htm

# Sync daemon
mv /tmp/hotspot-sync-daemon /usr/bin/hotspot-sync-daemon
chmod +x /usr/bin/hotspot-sync-daemon

# Init script
mv /tmp/hotspot-sync.init /etc/init.d/hotspot-sync
chmod +x /etc/init.d/hotspot-sync

# Install dependencies
opkg update
opkg install wget jsonfilter tc kmod-ifb iptables-mod-u32

# Configure
uci set hotspot.main.api_base="https://YOUR-VERCEL-APP.vercel.app"
uci set hotspot.main.api_key="your-sync-api-key"
uci set hotspot.main.sync_interval="30"
uci set hotspot.main.status_interval="2"
uci commit hotspot

# Enable services
/etc/init.d/hotspot-sync enable
/etc/init.d/hotspot-sync start

# Clear LuCI cache
rm -f /tmp/luci-*
EOF
```

## Firewall / Captive Portal (NoDogSplash)

The gate is **NoDogSplash 5.0.2** (`/etc/init.d/nodogsplash`, runtime conf
`/tmp/etc/nodogsplash_cfg015847.conf`). Do **not** add fw4 LAN→WAN ACCEPT
rules for 443/53 — those bypass the portal. Preauth allows live only in
UCI `nodogsplash.@nodogsplash[0].preauthenticated_users`.

### Walled garden (portal reachable without full internet)

```bash
uci -q delete nodogsplash.@nodogsplash[0].preauthenticated_users
uci add_list nodogsplash.@nodogsplash[0].preauthenticated_users="allow udp port 53"
uci add_list nodogsplash.@nodogsplash[0].preauthenticated_users="allow tcp port 53"

# Vercel edge IPs (re-resolve when they rotate)
for ip in 64.29.17.3 64.29.17.67 64.29.17.131 64.29.17.195 \
          216.198.79.3 216.198.79.67 216.198.79.131 216.198.79.195 \
          76.76.21.112; do
  uci add_list nodogsplash.@nodogsplash[0].preauthenticated_users="allow tcp port 443 to $ip"
  uci add_list nodogsplash.@nodogsplash[0].preauthenticated_users="allow tcp port 80 to $ip"
done
uci commit nodogsplash
/etc/init.d/nodogsplash restart
```

NDS already DNATs preauth HTTP:80 → `192.168.1.1:2050` and REJECTs
everything else (except DNS + walled-garden IPs). Authenticated clients
get `FirewallRule allow all`.

### Do not enable DNS catch-all

`dhcp.@dnsmasq[0].address='/#/192.168.1.1'` breaks HTTPS cert validation
for the Vercel portal. Leave it unset; real DNS must work preauth.

### Block IPv6 bypass (NDS is IPv4-only)

```bash
uci set dhcp.lan.ra='disabled'
uci set dhcp.lan.dhcpv6='disabled'
uci commit dhcp
mkdir -p /usr/share/nftables.d/chain-pre/forward
echo 'iifname "br-lan" meta nfproto ipv6 ip6 nexthdr != ipv6-icmp drop' \
  > /usr/share/nftables.d/chain-pre/forward/90-drop-lan-ipv6.nft
fw4 reload
```

### Remove fw4 portal bypasses (if present)

```bash
uci -q delete firewall.@rule[13]   # verify name first: uci show firewall | grep 'Allow HTTPS'
uci commit firewall
fw4 reload
```

### Splash page

Branded template: `/etc/nodogsplash/htdocs/splash.html` (repo copy:
`openwrt/nodogsplash/splash.html`; vars `$authaction $tok $redir $error_msg`).
HotZone design system + live plans from `/api/plans` (CORS open). Local
fallback redirect to Vercel: `/www/index.html`.

**Note:** Requests sourced from the router itself (wget on 192.168.1.1)
may return HTTP 500 — test from a LAN client IP instead.

### Router admin (LuCI)

Pre-auth clients may reach the router on `22`, `53`, `67`, `80`, **`8080`**,
**`443`** (`users_to_router`). Port 80 is captive-redirected by NDS, so use:

- `http://192.168.1.1:8080/cgi-bin/luci/` (uhttpd `portal` instance — lua_prefix enabled)
- `https://192.168.1.1/cgi-bin/luci/` (self-signed cert)

Admin → Routers has a **Router admin** button (per-router `routers.admin_url`;
defaults to the 8080 URL). LAN-only — do not expose uhttpd on WAN.

```bash
uci add_list nodogsplash.@nodogsplash[0].users_to_router='allow tcp port 8080'
uci add_list nodogsplash.@nodogsplash[0].users_to_router='allow tcp port 443'
uci commit nodogsplash
uci set uhttpd.portal.lua_prefix='/cgi-bin/luci=/usr/lib/lua/luci/sgi/uhttpd.lua'
uci commit uhttpd
/etc/init.d/uhttpd restart
/etc/init.d/nodogsplash restart
```

## Testing

```bash
# Test voucher verification
hotspot-voucher verify T-ABCD-EFGH

# Test applying voucher (replace with real client MAC/IP)
hotspot-voucher apply T-ABCD-EFGH aa:bb:cc:dd:ee:ff 192.168.1.100

# Manual sync
hotspot-voucher sync 0

# View active vouchers
cat /tmp/voucher_active.log

# Check sync daemon log
tail -f /var/log/hotspot.log
```

## How It Works

1. **Client connects** → Redirected to `http://router:8080/cgi-bin/luci/hotspot`
2. **Enters voucher** → POST to `/hotspot/login` → Calls web app `/api/vouchers/verify`
3. **On success** → Browser authorizes the router directly (`/cgi-bin/hotspot?authorize`); if that fails, `/api/vouchers/authorize` queues the command
4. **Background sync** → `hotspot-sync-daemon`:
   - Pulls new vouchers from `/api/vouchers/sync` every `sync_interval` (default 30s)
   - Pushes status/clients/active to `/api/router/sync` every `status_interval` (default 2s)
   - Receives queued admin commands (kick/block/unblock/authorize) and runs them locally
5. **Admin dashboard** → Reads the last snapshot from the DB (no inbound connection to the router)

Vercel does **not** need `ROUTER_URL` / `ROUTER_SECRET` for admin status. Splash still uses `ROUTER_SECRET` only as a Bearer value when the captive-portal browser talks to the router.

## Customization

Edit `/etc/config/hotspot`:
```bash
uci set hotspot.main.api_base="https://your-app.vercel.app"
uci set hotspot.qos.default_download="10240"
uci commit hotspot
```

## Voucher login, one-device lock and personal Wi-Fi passwords

Each voucher is `ID@token` (for example `200001@3244`). The first device that uses it keeps it until
the voucher ends; the owner can free it with **Reset** in Admin → Vouchers. Time runs from the first use.

Paid orders wait in Admin → Payments until the owner has checked the transaction ID.

After deploying the web app, update the router:

```sh
scp openwrt/nodogsplash/binauth.sh root@192.168.1.1:/etc/nodogsplash/binauth.sh
scp openwrt/nodogsplash/splash.html root@192.168.1.1:/etc/nodogsplash/htdocs/splash.html
scp openwrt/hotspot-sync-daemon root@192.168.1.1:/usr/bin/hotspot-sync-daemon
scp openwrt/hotspot-passwords.sh root@192.168.1.1:/usr/bin/hotspot-passwords
scp openwrt/hotspot-autologin.sh root@192.168.1.1:/usr/bin/hotspot-autologin
scp openwrt/www-cgi/hotspot root@192.168.1.1:/www/cgi-bin/hotspot
ssh root@192.168.1.1 "chmod 755 /etc/nodogsplash/binauth.sh /usr/bin/hotspot-sync-daemon /usr/bin/hotspot-passwords /usr/bin/hotspot-autologin /www/cgi-bin/hotspot; /etc/init.d/hotspot-sync restart; /etc/init.d/nodogsplash restart"
```

`hotspot.main.api_key` must equal the server's `SYNC_API_KEY`; the router needs it to lock a voucher to a device.

Personal Wi-Fi passwords are off until you run this **on the router** (not yet tried on real hardware;
use a cable so you cannot lock yourself out):

```sh
hotspot-passwords setup "a-signup-password"   # undo with: hotspot-passwords off
```

The hotspot Wi-Fi becomes WPA2. New customers join with the signup password to buy; voucher holders can
use their own `ID@token` as the Wi-Fi password. At most 300 live vouchers are loaded.

## Plans on connect, automatic login, remote use

A new device gets the login page by itself (the phone's captive-portal popup) with the plans on it.
A device that bought a plan on the hotspot, or used a code before, is connected without typing anything
(`hotspot-autologin`, checked every few seconds).

From anywhere: customers see their time left at `/account`; the owner signs in at `/admin` to approve
payments, see connected devices, and kick or block them.

