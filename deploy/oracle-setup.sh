#!/usr/bin/env bash
# 念园 — one-command setup for an Oracle Cloud (or any) Ubuntu 24.04 server.
# Run it again at any time to update to the latest version from GitHub.
#
#   curl -fsSL https://raw.githubusercontent.com/qinshi599/nianyuan/main/deploy/oracle-setup.sh | sudo bash
#
# Optional: DOMAIN=nianyuan.example.com to use your own domain (point its A record at this server first).
# Without it, the site gets a free HTTPS address of the form <ip-with-dashes>.sslip.io.
set -euo pipefail

REPO=https://github.com/qinshi599/nianyuan.git
APP=/opt/nianyuan
DATA=/var/lib/nianyuan

[ "$(id -u)" = 0 ] || { echo "请用 sudo 运行 / run with sudo"; exit 1; }
say(){ printf '\n\033[1;33m== %s\033[0m\n' "$*"; }

say "1/6 安装基础软件 / base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl ca-certificates iptables-persistent caddy >/dev/null

say "2/6 安装 Node.js 22"
need_node=1
if command -v node >/dev/null; then
  major=$(node -p 'process.versions.node.split(".")[0]'); minor=$(node -p 'process.versions.node.split(".")[1]')
  { [ "$major" -gt 22 ] || { [ "$major" = 22 ] && [ "$minor" -ge 13 ]; }; } && need_node=0
fi
if [ $need_node = 1 ]; then
  case "$(uname -m)" in aarch64|arm64) arch=arm64;; x86_64) arch=x64;; *) echo "unsupported arch"; exit 1;; esac
  file=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | awk -v a="linux-$arch.tar.xz" '$2 ~ a"$" {print $2}')
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$file" | tar -xJ -C /usr/local --strip-components=1
fi
node --version

say "3/6 下载念园 / fetch the code"
id nianyuan >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin nianyuan
mkdir -p "$DATA"; chown nianyuan:nianyuan "$DATA"
if [ -d "$APP/.git" ]; then git -C "$APP" fetch -q origin main && git -C "$APP" reset -q --hard origin/main
else rm -rf "$APP"; git clone -q --depth 1 "$REPO" "$APP"; fi
git -C "$APP" log --oneline -1

say "4/6 设置开机自启 / systemd service"
cat > /etc/systemd/system/nianyuan.service <<UNIT
[Unit]
Description=Nianyuan memorial garden
After=network.target

[Service]
User=nianyuan
WorkingDirectory=$APP
Environment=PORT=3000 HOST=127.0.0.1 DB_PATH=$DATA/nianyuan.db
ExecStart=/usr/local/bin/node --no-warnings server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q nianyuan
systemctl restart nianyuan

say "5/6 打开防火墙 80/443 / open firewall"
for p in 80 443; do
  iptables -C INPUT -p tcp --dport $p -m state --state NEW -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 1 -p tcp --dport $p -m state --state NEW -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1 || true

say "6/6 配置网址和 HTTPS / address + HTTPS"
IP=$(curl -fsS4 https://ifconfig.me || curl -fsS4 https://api.ipify.org)
HOSTNAME_=${DOMAIN:-${IP//./-}.sslip.io}
cat > /etc/caddy/Caddyfile <<CADDY
$HOSTNAME_ {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
CADDY
systemctl enable -q caddy
systemctl reload caddy 2>/dev/null || systemctl restart caddy

sleep 2
if curl -fsS http://127.0.0.1:3000/healthz >/dev/null; then
  printf '\n\033[1;32m念园已经运行 / Nianyuan is running:\033[0m  https://%s\n' "$HOSTNAME_"
  echo "第一次打开可能要等半分钟，等 HTTPS 证书签好。如果打不开，检查 Oracle 控制台里的安全列表有没有放行 80 和 443 端口。"
else
  echo "服务没有启动成功，看日志：journalctl -u nianyuan -n 50"; exit 1
fi
