#!/usr/bin/env bash
# Install the Agenda Link relay page on your own Linux server (Debian/Ubuntu), served by nginx.
#
# Examples:
#   sudo ./install-relay.sh --tailscale              # private: only reachable from your Tailscale devices
#   sudo ./install-relay.sh --listen 0.0.0.0 --port 8080
#   sudo ./install-relay.sh --domain relay.example.com --port 80   # then add HTTPS with certbot
#   sudo ./install-relay.sh --uninstall
#
# The page is a single static file (docs/index.html). It stores nothing and cannot send anything:
# the note path stays after the "#" of the link and never reaches the server.
set -euo pipefail

PORT=8166
LISTEN=""
DOMAIN="_"
DIR=/var/www/agenda-link
TAILSCALE=0
DRY_RUN=0
UNINSTALL=0
SRC_URL="https://raw.githubusercontent.com/ledokter/agenda-link/main/docs/index.html"
SITE=/etc/nginx/sites-available/agenda-link
SYSCTL=/etc/sysctl.d/60-agenda-link.conf

usage() {
	cat <<EOF
Usage: sudo $0 [options]

  --tailscale        Listen only on this machine's Tailscale IP (private hosting)
  --listen IP        Address to listen on (default: all addresses, or the Tailscale IP with --tailscale)
  --port N           Port (default: $PORT)
  --domain NAME      Domain name for this site (default: any)
  --dir PATH         Where to put the page (default: $DIR)
  --dry-run          Show what would be done, change nothing
  --uninstall        Remove the page and its nginx site
  -h, --help         This help
EOF
}

while [ $# -gt 0 ]; do
	case "$1" in
		--tailscale) TAILSCALE=1 ;;
		--listen) LISTEN="${2:?--listen needs an address}"; shift ;;
		--port) PORT="${2:?--port needs a number}"; shift ;;
		--domain) DOMAIN="${2:?--domain needs a name}"; shift ;;
		--dir) DIR="${2:?--dir needs a path}"; shift ;;
		--dry-run) DRY_RUN=1 ;;
		--uninstall) UNINSTALL=1 ;;
		-h|--help) usage; exit 0 ;;
		*) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
	esac
	shift
done

case "$PORT" in ''|*[!0-9]*) echo "Invalid port: $PORT" >&2; exit 1 ;; esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then echo "The port must be between 1 and 65535." >&2; exit 1; fi

run() { if [ "$DRY_RUN" = 1 ]; then echo "+ $*"; else "$@"; fi; }
write() { # write <file>, content on stdin
	if [ "$DRY_RUN" = 1 ]; then echo "+ write $1:"; sed 's/^/    /'; else cat > "$1"; fi
}

if [ "$DRY_RUN" = 0 ] && [ "$(id -u)" != 0 ]; then
	echo "Run this script as root (sudo)." >&2; exit 1
fi

if [ "$UNINSTALL" = 1 ]; then
	run rm -f /etc/nginx/sites-enabled/agenda-link "$SITE" "$SYSCTL"
	run rm -rf "$DIR"
	if command -v nginx >/dev/null && [ -s /run/nginx.pid ]; then run nginx -t && run nginx -s reload; fi
	echo "Relay page removed. Links pointing to it no longer open notes."
	exit 0
fi

# 1. Address to listen on
if [ "$TAILSCALE" = 1 ] && [ -z "$LISTEN" ]; then
	command -v tailscale >/dev/null || { echo "Tailscale is not installed on this machine." >&2; exit 1; }
	LISTEN="$(tailscale ip -4 | head -n1)"
	[ -n "$LISTEN" ] || { echo "No Tailscale IP: is Tailscale connected (tailscale up)?" >&2; exit 1; }
fi
if [ -n "$LISTEN" ] && [ "$LISTEN" != "0.0.0.0" ]; then
	LISTEN_DIRECTIVE="$LISTEN:$PORT"
	HOST="$LISTEN"
else
	LISTEN_DIRECTIVE="$PORT"
	HOST="$(hostname -I 2>/dev/null | awk '{print $1}')"
fi
[ "$DOMAIN" != "_" ] && HOST="$DOMAIN"

# 2. nginx
if ! command -v nginx >/dev/null; then
	echo "Installing nginx…"
	run apt-get update -q
	run apt-get install -y -q nginx
fi

# 3. The page itself
run mkdir -p "$DIR"
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$HERE/../docs/index.html" ]; then
	run install -m 644 "$HERE/../docs/index.html" "$DIR/index.html"
else
	echo "Downloading the relay page from GitHub…"
	run curl -fsSL "$SRC_URL" -o "$DIR/index.html"
	run chmod 644 "$DIR/index.html"
fi

# 4. nginx site: one static page, no access log (visitor IPs are not recorded).
write "$SITE" <<EOF
# Agenda Link relay page, installed by install-relay.sh
server {
    listen $LISTEN_DIRECTIVE;
    server_name $DOMAIN;
    root $DIR;
    access_log off;
    add_header Referrer-Policy "no-referrer" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Cache-Control "no-cache" always;
    location = / { try_files /index.html =404; }
    location / { return 404; }
}
EOF
run ln -sf "$SITE" /etc/nginx/sites-enabled/agenda-link

# 5. Listening on a Tailscale IP: allow nginx to start before Tailscale has brought the address up at boot.
if [ "$TAILSCALE" = 1 ]; then
	echo "net.ipv4.ip_nonlocal_bind = 1" | write "$SYSCTL"
	run sysctl -q -p "$SYSCTL"
fi

run nginx -t
if [ -d /run/systemd/system ]; then
	run systemctl enable --now nginx
	run systemctl reload nginx
elif [ -s /run/nginx.pid ]; then
	run nginx -s reload
else
	run nginx
fi

URL="http://$HOST:$PORT/"
[ "$PORT" = 80 ] && URL="http://$HOST/"
echo
echo "Relay page installed."
echo "In Obsidian: Settings → Agenda Link → Relay page address:"
echo "    $URL"
if [ "$TAILSCALE" = 1 ]; then
	echo "Only devices connected to your tailnet can open it. Traffic is encrypted by Tailscale."
elif [ "$DOMAIN" != "_" ]; then
	echo "For HTTPS: sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx -d $DOMAIN"
fi
if [ "$DRY_RUN" = 0 ] && command -v curl >/dev/null; then
	sleep 1
	if curl -fsS -o /dev/null -H "Host: ${DOMAIN/#_/localhost}" "http://${LISTEN:-127.0.0.1}:$PORT/" 2>/dev/null; then echo "Check: the page answers."; else echo "Check: no answer on port $PORT; look at your firewall and 'nginx -t'." >&2; fi
fi
