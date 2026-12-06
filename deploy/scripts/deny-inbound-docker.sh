#!/usr/bin/env bash
set -Eeuo pipefail

if ! iptables -w -nL DOCKER-USER >/dev/null 2>&1; then
  echo '[sgs-firewall] Docker DOCKER-USER chain is unavailable' >&2
  exit 1
fi

wan_interface="$(ip -o route get 1.1.1.1 | awk '{ for (i = 1; i <= NF; i++) if ($i == "dev") { print $(i + 1); exit } }')"
if [[ -z "$wan_interface" || ! "$wan_interface" =~ ^[a-zA-Z0-9_.:-]+$ ]]; then
  echo '[sgs-firewall] default-route interface could not be resolved' >&2
  exit 1
fi

rule=(-i "$wan_interface" -m conntrack --ctstate NEW -j DROP)
if ! iptables -w -C DOCKER-USER "${rule[@]}" >/dev/null 2>&1; then
  iptables -w -I DOCKER-USER 1 "${rule[@]}"
fi
