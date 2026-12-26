#!/bin/sh
# NoDogSplash asks this script whether a voucher may connect. The server decides, so that a voucher
# stays with one device and only its remaining time is given.
LOGFILE="/tmp/ndslog.log"
BOUND="/etc/nodogsplash/bound.list"   # code mac ends download upload: used when the server is unreachable
API_BASE=$(uci -q get hotspot.main.api_base)
[ -n "$API_BASE" ] || API_BASE="https://hotzone-delta.vercel.app"

log_msg() { echo "$(date '+%Y-%m-%d %H:%M:%S') binauth: $1" >> "$LOGFILE"; }
deny() { log_msg "DENIED $1"; echo "0"; exit 1; }
num() { echo "$1" | grep -o "\"$2\":[ ]*[0-9]*" | head -n1 | grep -o '[0-9]*$'; }

[ "$1" = "auth_client" ] || exit 0
MAC=$(echo "$2" | tr 'A-F' 'a-f')
IP="$3"
# some NoDogSplash versions pass a user name here instead of the address
case "$IP" in *.*.*.*) ;; *) IP=$(awk -v m="$MAC" 'tolower($4) == m {print $1; exit}' /proc/net/arp) ;; esac
CODE=$(echo "$4" | sed 's/%40/@/g' | tr 'a-z' 'A-Z' | tr -d ' ')

case "$CODE" in ''|*[!A-Z0-9@-]*) deny "malformed input from $MAC" ;; esac
case "$MAC" in *[!0-9a-f:]*) deny "bad address" ;; esac

RESPONSE=$(wget -q -O - --timeout=10 --header="Content-Type: application/json" --header="x-api-key: $(uci -q get hotspot.main.api_key)" \
    --post-data="{\"code\":\"$CODE\",\"mac\":\"$MAC\"}" "$API_BASE/api/vouchers/verify" 2>/dev/null)

if echo "$RESPONSE" | grep -q '"valid":[ ]*true'; then
    DURATION=$(num "$RESPONSE" duration)
    DL=$(num "$RESPONSE" download)
    UL=$(num "$RESPONSE" upload)
    [ -n "$DURATION" ] && [ -n "$DL" ] && [ -n "$UL" ] || deny "$MAC: bad answer"
    [ -f "$BOUND" ] && sed -i "/^$CODE /d" "$BOUND"
    echo "$CODE $MAC $(($(date +%s) + DURATION)) $DL $UL" >> "$BOUND"
elif [ -z "$RESPONSE" ] && [ -f "$BOUND" ] && ! wget -q -O /dev/null --timeout=10 "$API_BASE/api/plans" 2>/dev/null; then
    # server unreachable: only the device that already used this voucher, only for the time left
    LINE=$(grep "^$CODE $MAC " "$BOUND" | head -n1)
    [ -n "$LINE" ] || deny "$MAC: server unreachable or voucher refused"
    set -- $LINE
    DURATION=$(($3 - $(date +%s)))
    DL=$4
    UL=$5
    [ "$DURATION" -gt 0 ] || deny "$MAC: voucher ended"
else
    deny "$MAC: voucher refused"
fi

log_msg "ACCEPTED $MAC for ${DURATION}s"

# speed limit for this client, applied by the local control script
SECRET=""
[ -f /etc/hotspot.secret ] && SECRET=$(grep '^ROUTER_SECRET=' /etc/hotspot.secret | head -n1 | cut -d= -f2- | tr -d '\r\n')
if [ -n "$SECRET" ]; then
    body=$(printf '{"code":"%s","ip":"%s","mac":"%s","duration":%s,"download":%s,"upload":%s}' "$CODE" "$IP" "$MAC" "$DURATION" "$DL" "$UL")
    printf '%s' "$body" | REQUEST_METHOD=POST QUERY_STRING='action=authorize' CONTENT_LENGTH=$(printf '%s' "$body" | wc -c) \
        HTTP_AUTHORIZATION="Bearer $SECRET" sh /www/cgi-bin/hotspot 2>/dev/null | grep -q '"success":true' || log_msg "WARN speed limit not applied for $IP"
fi

echo "$DURATION $UL $DL"
exit 0
