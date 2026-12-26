#!/bin/sh
# Connects subscribers without asking for their code. Deploy as /usr/bin/hotspot-autologin (chmod 755).
# A device that is waiting on the login page and has a live voucher is let in; others see the plans.
API_BASE=$(uci -q get hotspot.main.api_base)
API_KEY=$(uci -q get hotspot.main.api_key)
KICKED=/tmp/hotzone.kicked   # devices the owner removed; they must enter the code themselves

waiting=""
for mac in $(ndsctl json 2>/dev/null | jsonfilter -e '@.clients[*].mac' 2>/dev/null); do
    [ "$(ndsctl json "$mac" 2>/dev/null | jsonfilter -e '@.state' 2>/dev/null)" = "Preauthenticated" ] || continue
    mac=$(echo "$mac" | tr 'A-F' 'a-f')
    grep -qx "$mac" $KICKED 2>/dev/null || waiting="$waiting $mac"
done
[ -n "$waiting" ] || exit 0

list=$(wget -qO- --timeout=10 --header="x-api-key: $API_KEY" "$API_BASE/api/router/subscriptions" 2>/dev/null) || exit 1
[ "$(printf '%s\n' "$list" | head -n1)" = "#hotzone" ] || exit 1

for mac in $waiting; do
    code=$(printf '%s\n' "$list" | awk -v m="$mac" '$1 == m {print $2; exit}')
    [ -n "$code" ] || continue
    # the same check, time limit and speed limit as typing the code; prints "seconds upload download"
    out=$(sh /etc/nodogsplash/binauth.sh auth_client "$mac" "" "$code") || continue
    secs=${out%% *}
    ndsctl auth "$mac" $(((secs + 59) / 60)) 0 0 0 0 >/dev/null 2>&1
done
