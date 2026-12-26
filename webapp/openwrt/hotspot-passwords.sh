#!/bin/sh
# Keeps the Wi-Fi password list in step with the vouchers. Deploy as /usr/bin/hotspot-passwords (chmod 755).
#   hotspot-passwords              one update (the sync daemon runs this)
#   hotspot-passwords setup PASS   switch the hotspot Wi-Fi to WPA2. PASS is the signup password for new customers
#   hotspot-passwords off          go back to an open hotspot Wi-Fi
# The hotspot Wi-Fi is the access point on the "lan" network; set hotspot.main.wifi_iface to choose another.
DIR=/var/run/hostapd
LIST=$DIR/hotzone.psk
API_BASE=$(uci -q get hotspot.main.api_base)
API_KEY=$(uci -q get hotspot.main.api_key)

ifaces() {
    chosen=$(uci -q get hotspot.main.wifi_iface)
    [ -n "$chosen" ] && { echo "$chosen"; return; }
    uci -q show wireless | sed -n "s/^wireless\.\([^.]*\)=wifi-iface$/\1/p" | while read -r s; do
        [ "$(uci -q get wireless.$s.mode)" = "ap" ] && [ "$(uci -q get wireless.$s.network)" = "lan" ] && echo "$s"
    done
}

update() {
    mkdir -p $DIR
    [ -f $LIST ] || : > $LIST
    new=$(wget -qO- --timeout=10 --header="x-api-key: $API_KEY" "$API_BASE/api/router/passwords" 2>/dev/null) || return 1
    # keep the old list unless the server really answered
    [ "$(printf '%s\n' "$new" | head -n1)" = "#hotzone" ] || return 1
    printf '%s\n' "$new" | grep -E '^keyid=[0-9]{6} ([0-9a-f]{2}:){5}[0-9a-f]{2} [0-9]{6}@[0-9]{4}$' > $LIST.new
    if cmp -s $LIST.new $LIST; then rm -f $LIST.new; return 0; fi
    mv $LIST.new $LIST
    chown root:network $LIST 2>/dev/null && chmod 640 $LIST || chmod 644 $LIST
    ubus call hostapd reload >/dev/null 2>&1
}

case "$1" in
    setup)
        pass="$2"
        [ ${#pass} -ge 8 ] && [ ${#pass} -le 63 ] || { echo "Give a signup password of 8 to 63 characters."; exit 1; }
        [ -n "$(ifaces)" ] || { echo "No access point found on the lan network."; exit 1; }
        mkdir -p $DIR; [ -f $LIST ] || : > $LIST; chmod 644 $LIST
        for s in $(ifaces); do
            uci set wireless.$s.encryption=psk2
            uci set wireless.$s.key="$pass"
            uci set wireless.$s.wpa_psk_file=$LIST
            echo "secured $s"
        done
        uci set hotspot.main.wifi_passwords=1
        uci commit wireless; uci commit hotspot
        wifi reload
        update || echo "Could not fetch the voucher list yet; the daemon keeps trying."
        ;;
    off)
        for s in $(ifaces); do
            uci set wireless.$s.encryption=none
            uci -q delete wireless.$s.key
            uci -q delete wireless.$s.wpa_psk_file
        done
        uci set hotspot.main.wifi_passwords=0
        uci commit wireless; uci commit hotspot
        wifi reload
        ;;
    *) update ;;
esac
