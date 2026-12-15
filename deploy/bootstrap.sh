#!/usr/bin/env bash
set -Eeuo pipefail

fail() {
  printf '[sgs-bootstrap] %s\n' "$1" >&2
  exit 1
}

[[ "${EUID:-$(id -u)}" -eq 0 ]] || fail 'run with sudo on a fresh Ubuntu host'
[[ -n "${DEPLOY_SSH_PUBLIC_KEY:-}" ]] || fail 'DEPLOY_SSH_PUBLIC_KEY is required; no password login is configured'
[[ "$DEPLOY_SSH_PUBLIC_KEY" != *$'\n'* && "$DEPLOY_SSH_PUBLIC_KEY" != *$'\r'* ]] || fail 'provide one public SSH key line'
[[ "$DEPLOY_SSH_PUBLIC_KEY" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|sk-ssh-ed25519@openssh.com)[[:space:]] ]] || fail 'unsupported SSH public-key type'

ssh_port="${SSH_PORT:-22}"
[[ "$ssh_port" =~ ^[0-9]{1,5}$ ]] && (( ssh_port >= 1 && ssh_port <= 65535 )) || fail 'SSH_PORT must be a valid TCP port'
[[ -r /etc/os-release ]] || fail 'cannot identify operating system'
# shellcheck disable=SC1091
source /etc/os-release
[[ "${ID:-}" == ubuntu && "${VERSION_ID:-}" == 24.04 ]] || fail 'only a fresh Ubuntu 24.04 host is supported by this draft'

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
free_mb="$(df -Pm / | awk 'NR == 2 { print $4 }')"
[[ "$free_mb" =~ ^[0-9]+$ ]] && (( free_mb >= 6144 )) || fail 'at least 6 GiB of free root-disk space is required for the 4 GiB swap file'

public_key_file="$(mktemp)"
trap 'rm -f -- "$public_key_file"' EXIT
printf '%s\n' "$DEPLOY_SSH_PUBLIC_KEY" > "$public_key_file"
ssh-keygen -lf "$public_key_file" >/dev/null 2>&1 || fail 'DEPLOY_SSH_PUBLIC_KEY is not a valid public key'
rm -f -- "$public_key_file"
trap - EXIT

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates chrony curl fail2ban iptables openssh-server python3 unattended-upgrades ufw docker.io docker-compose-v2

if ! getent group docker >/dev/null; then groupadd docker; fi
if ! id sgs-deploy >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash --groups docker sgs-deploy
else
  usermod --append --groups docker --shell /bin/bash sgs-deploy
fi
install -d -m 0700 -o sgs-deploy -g sgs-deploy /home/sgs-deploy/.ssh
if [[ ! -e /home/sgs-deploy/.ssh/authorized_keys ]]; then
  install -m 0600 -o sgs-deploy -g sgs-deploy /dev/null /home/sgs-deploy/.ssh/authorized_keys
fi
chown sgs-deploy:sgs-deploy /home/sgs-deploy/.ssh/authorized_keys
chmod 0600 /home/sgs-deploy/.ssh/authorized_keys
if ! grep -Fxq -- "$DEPLOY_SSH_PUBLIC_KEY" /home/sgs-deploy/.ssh/authorized_keys; then
  printf '%s\n' "$DEPLOY_SSH_PUBLIC_KEY" >> /home/sgs-deploy/.ssh/authorized_keys
fi

install -d -m 0755 /etc/ssh/sshd_config.d
cat > /etc/ssh/sshd_config.d/00-sgs-hardening.conf <<EOF
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
AllowUsers sgs-deploy
Port $ssh_port
EOF
sshd -t || fail 'sshd rejected the hardening configuration; inspect it before continuing'

timedatectl set-timezone America/Sao_Paulo
systemctl enable --now chrony apt-daily.timer apt-daily-upgrade.timer
cat > /etc/fail2ban/jail.d/sgs-ssh.local <<'EOF'
[sshd]
enabled = true

[DEFAULT]
findtime = 10m
maxretry = 5
bantime = 1h
EOF
systemctl enable --now fail2ban

if [[ ! -f /swapfile ]]; then
  fallocate -l 4G /swapfile
  chmod 0600 /swapfile
  mkswap /swapfile >/dev/null
else
  swap_bytes="$(stat -c %s /swapfile)"
  [[ "$swap_bytes" == 4294967296 ]] || fail 'existing /swapfile has an unexpected size; manual review is required'
fi
if ! swapon --noheadings --raw --show=NAME | grep -Fxq /swapfile; then
  swapon /swapfile
fi
grep -q '^/swapfile[[:space:]]' /etc/fstab || printf '/swapfile none swap sw 0 0\n' >> /etc/fstab

install -d -m 0755 /etc/docker
python3 - <<'PY'
import json
import os
import tempfile

path = '/etc/docker/daemon.json'
config = {}
if os.path.exists(path):
    with open(path, encoding='utf-8') as source:
        config = json.load(source)
required = {
    'log-driver': 'json-file',
    'log-opts': {'max-size': '10m', 'max-file': '5'},
    'live-restore': True,
}
for key, value in required.items():
    current = config.get(key)
    if current is not None and current != value:
        raise SystemExit('[sgs-bootstrap] conflicting Docker daemon setting: ' + key)
    config[key] = value
fd, temporary = tempfile.mkstemp(prefix='daemon.', suffix='.json', dir='/etc/docker')
try:
    with os.fdopen(fd, 'w', encoding='utf-8') as target:
        json.dump(config, target, indent=2, sort_keys=True)
        target.write('\n')
    os.chmod(temporary, 0o644)
    os.replace(temporary, path)
finally:
    if os.path.exists(temporary):
        os.unlink(temporary)
PY

install -m 0755 "$script_dir/scripts/deny-inbound-docker.sh" /usr/local/sbin/sgs-deny-inbound-docker.sh
install -m 0755 "$script_dir/scripts/run-backup.sh" /usr/local/sbin/sgs-run-backup.sh
install -m 0755 "$script_dir/scripts/monitor-host.sh" /usr/local/sbin/sgs-monitor-host.sh
install -m 0644 "$script_dir/systemd/sgs-docker-firewall.service" /etc/systemd/system/sgs-docker-firewall.service
install -m 0644 "$script_dir/systemd/sgs-backup-daily.service" /etc/systemd/system/sgs-backup-daily.service
install -m 0644 "$script_dir/systemd/sgs-backup-daily.timer" /etc/systemd/system/sgs-backup-daily.timer
install -m 0644 "$script_dir/systemd/sgs-backup-monthly.service" /etc/systemd/system/sgs-backup-monthly.service
install -m 0644 "$script_dir/systemd/sgs-backup-monthly.timer" /etc/systemd/system/sgs-backup-monthly.timer
install -m 0644 "$script_dir/systemd/sgs-monitor.service" /etc/systemd/system/sgs-monitor.service
install -m 0644 "$script_dir/systemd/sgs-monitor.timer" /etc/systemd/system/sgs-monitor.timer
systemctl enable --now docker
systemctl daemon-reload
systemctl enable --now sgs-docker-firewall.service

ufw default deny incoming
ufw default allow outgoing
ufw allow "$ssh_port/tcp"
ufw --force enable
systemctl reload ssh

unset DEPLOY_SSH_PUBLIC_KEY
printf '%s\n' '[sgs-bootstrap] complete; Docker daemon configuration is written but not restarted.'
printf '%s\n' '[sgs-bootstrap] verify a second SSH login with the configured key before closing this session.'
printf '%s\n' '[sgs-bootstrap] sgs-deploy is in the docker group, which grants root-equivalent control.'
printf '%s\n' '[sgs-bootstrap] backup and monitoring timers are installed but disabled; enable them after the first deploy (deploy/README.md, "Ativar backups e monitoramento").'
