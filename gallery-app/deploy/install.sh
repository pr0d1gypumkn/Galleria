#!/usr/bin/env bash
# Galleria installer and updater for Ubuntu 22.04+ / Debian 12+.
#
#   First install:  sudo ./deploy/install.sh
#   Update:         git pull && sudo ./deploy/install.sh
#
# What it sets up:
#   - Node.js 24 (NodeSource) and Caddy (automatic HTTPS) from their official apt repositories
#   - a locked-down "galleria" system user and systemd service
#   - app code in /opt/galleria/releases/<timestamp>, with /opt/galleria/current pointing at the live one
#   - data in /var/lib/galleria, config in /etc/galleria/galleria.env
#   - daily backups to /var/backups/galleria (systemd timer)
# A failed health check after an update rolls back to the previous release automatically.
#
# Settings can be passed as environment variables to skip the prompts, e.g.
#   sudo DOMAIN=photos.example.com PHOTOGRAPHER_EMAIL=me@example.com \
#        SMTP_HOST=smtp.example.com SMTP_USER=... SMTP_PASS=... MAIL_FROM='Photos <no-reply@example.com>' \
#        ./deploy/install.sh --non-interactive

set -Eeuo pipefail

APP_USER=galleria
INSTALL_DIR=/opt/galleria
DATA_DIR=/var/lib/galleria
CONF_DIR=/etc/galleria
ENV_FILE=$CONF_DIR/galleria.env
BACKUP_DIR=/var/backups/galleria
NODE_MAJOR=24
MIN_NODE=22.13 # node:sqlite without flags
KEEP_RELEASES=3
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

USE_CADDY=1
INTERACTIVE=1
RECONFIGURE=0

usage() {
  cat <<EOF
Usage: sudo $0 [options]

  --no-caddy         Don't install/configure Caddy (bring your own HTTPS proxy -> 127.0.0.1:\$PORT)
  --non-interactive  Never prompt; take settings from environment variables
  --reconfigure      Ask for settings again even if $ENV_FILE exists
  -h, --help         Show this help

Environment variables (used instead of prompting):
  DOMAIN PHOTOGRAPHER_EMAIL SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASS MAIL_FROM PORT MAX_UPLOAD_MB
  FEATURE_INVOICES BUSINESS_NAME BUSINESS_DETAILS CURRENCY INVOICE_TAX_RATE INVOICE_TAX_LABEL
  FEATURE_PAYMENTS STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET
EOF
}

for arg in "$@"; do
  case "$arg" in
    --no-caddy) USE_CADDY=0 ;;
    --non-interactive) INTERACTIVE=0 ;;
    --reconfigure) RECONFIGURE=1 ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; usage; exit 2 ;;
  esac
done
[[ -t 0 ]] || INTERACTIVE=0

log() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
trap 'die "install.sh failed at line $LINENO (command: $BASH_COMMAND)"' ERR

# ---------------------------------------------------------------------------
preflight() {
  [[ $EUID -eq 0 ]] || die "Run as root: sudo $0"
  command -v apt-get >/dev/null || die "This script supports Debian/Ubuntu (apt) only."
  command -v systemctl >/dev/null || die "systemd is required."
  [[ -f $SRC_DIR/server/package.json && -f $SRC_DIR/client/package.json ]] ||
    die "Run this from the repository: expected server/ and client/ next to deploy/ in $SRC_DIR"
}

version_ge() { [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" == "$2" ]]; }

install_packages() {
  log "Installing system packages"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg openssl sqlite3 rsync >/dev/null
  install -d -m 0755 /etc/apt/keyrings

  local have=""
  command -v node >/dev/null && have="$(node -v | sed 's/^v//')"
  if [[ -z $have ]] || ! version_ge "$have" "$MIN_NODE"; then
    log "Installing Node.js $NODE_MAJOR${have:+ (found $have, need >= $MIN_NODE)}"
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key |
      gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" \
      >/etc/apt/sources.list.d/nodesource.list
    apt-get update -qq
    apt-get install -y -qq nodejs >/dev/null
  fi
  log "Node.js $(node -v)"

  if [[ $USE_CADDY == 1 ]] && ! command -v caddy >/dev/null; then
    log "Installing Caddy"
    apt-get install -y -qq debian-keyring debian-archive-keyring >/dev/null 2>&1 || true
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
      gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
      >/etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
    apt-get install -y -qq caddy >/dev/null
  fi
}

create_user_and_dirs() {
  if ! id "$APP_USER" >/dev/null 2>&1; then
    log "Creating system user $APP_USER"
    useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"
  fi
  install -d -m 0755 -o root -g root "$INSTALL_DIR" "$INSTALL_DIR/releases"
  install -d -m 0750 -o "$APP_USER" -g "$APP_USER" "$DATA_DIR"
  install -d -m 0750 -o root -g "$APP_USER" "$CONF_DIR"
  install -d -m 0700 -o root -g root "$BACKUP_DIR"
}

# ---------------------------------------------------------------------------
# Configuration

ask() { # ask VAR "Prompt" [default] [secret]
  # A value passed in the environment wins; otherwise prompt, suggesting the current setting.
  local var=$1 prompt=$2 default=${3:-} secret=${4:-} value=${!1:-} current_var="CURRENT_$1"
  [[ -n ${!current_var:-} ]] && default=${!current_var}
  if [[ -z $value && $INTERACTIVE == 1 ]]; then
    local shown=$prompt
    if [[ -n $default && -n $secret ]]; then shown="$prompt [press Enter to keep current]"
    elif [[ -n $default ]]; then shown="$prompt [$default]"; fi
    if [[ -n $secret ]]; then read -rsp "$shown: " value; echo; else read -rp "$shown: " value; fi
  fi
  printf -v "$var" '%s' "${value:-$default}"
}

normalize_bool() { # normalize_bool VAR: yes/y/on/1/true -> true, no/n/off/0/false -> false
  local v=${!1,,}
  case $v in
    y | yes | on | 1 | true) printf -v "$1" true ;;
    n | no | off | 0 | false) printf -v "$1" false ;;
    *) die "$1 must be yes or no (got '${!1}')" ;;
  esac
}

env_quote() { # double-quote a value for a systemd EnvironmentFile
  local v=${1//\\/\\\\}
  v=${v//\"/\\\"}
  printf '"%s"' "$v"
}

load_existing_env() { # load_existing_env [prefix]: read the current config file into variables
  [[ -f $ENV_FILE ]] || return 0
  local prefix=${1:-} line key val
  while IFS= read -r line; do
    [[ $line =~ ^([A-Z_]+)=(.*)$ ]] || continue
    key=$prefix${BASH_REMATCH[1]} val=${BASH_REMATCH[2]}
    val=${val#\"} val=${val%\"} val=${val//\\\"/\"} val=${val//\\\\/\\}
    [[ -z ${!key:-} ]] && printf -v "$key" '%s' "$val"
  done <"$ENV_FILE"
  local app_url="${prefix}APP_URL" domain="${prefix}DOMAIN"
  [[ -z ${!domain:-} && -n ${!app_url:-} ]] && printf -v "$domain" '%s' "${!app_url#https://}"
  return 0
}

configure() {
  if [[ -f $ENV_FILE && $RECONFIGURE == 0 ]]; then
    log "Keeping existing configuration in $ENV_FILE (use --reconfigure to change it)"
    load_existing_env
    return
  fi
  load_existing_env CURRENT_ # current values become the suggested defaults
  log "Configuration"
  ask DOMAIN "Domain name for the site (DNS must point to this server), e.g. photos.example.com"
  ask PHOTOGRAPHER_EMAIL "Photographer's email (this address signs in with full access)"
  ask SMTP_HOST "SMTP server for sending sign-in codes, e.g. smtp.postmarkapp.com"
  ask SMTP_PORT "SMTP port" "587"
  local secure_default=false
  [[ ${SMTP_PORT:-} == 465 ]] && secure_default=true
  ask SMTP_SECURE "Use implicit TLS (true for port 465, false for STARTTLS on 587)" "$secure_default"
  ask SMTP_USER "SMTP username (blank if none)"
  ask SMTP_PASS "SMTP password (blank if none)" "" secret
  ask MAIL_FROM "From address for emails" "Galleria <no-reply@${DOMAIN:-example.com}>"
  ask MAX_UPLOAD_MB "Maximum size per photo in MB" "50"
  PORT=${PORT:-${CURRENT_PORT:-4000}}

  # Optional features (see README: "Optional features").
  ask FEATURE_INVOICES "Enable invoicing? (yes/no)" "true"
  normalize_bool FEATURE_INVOICES
  if [[ $FEATURE_INVOICES == true ]]; then
    ask BUSINESS_NAME "Business name shown on invoices" "Galleria"
    ask BUSINESS_DETAILS "Address / tax number for invoices (type \\n between lines; blank for none)"
    ask CURRENCY "Invoice currency (3-letter code)" "CAD"
    ask INVOICE_TAX_RATE "Default sales tax % on invoices (e.g. 5 for GST, 0 for none)" "0"
    ask INVOICE_TAX_LABEL "Name of that tax" "Tax"
    ask FEATURE_PAYMENTS "Accept card payments online with Stripe? (yes/no)" "false"
    normalize_bool FEATURE_PAYMENTS
  else
    FEATURE_PAYMENTS=false
  fi
  if [[ $FEATURE_PAYMENTS == true ]]; then
    if [[ $INTERACTIVE == 1 ]]; then
      echo "  Stripe keys are under dashboard.stripe.com > Developers. Add a webhook endpoint for"
      echo "  https://${DOMAIN:-your-domain}/payments/stripe/webhook with the events checkout.session.completed"
      echo "  and checkout.session.async_payment_succeeded, then copy its signing secret (whsec_...)."
    fi
    ask STRIPE_SECRET_KEY "Stripe secret key (sk_live_... or sk_test_...)" "" secret
    ask STRIPE_WEBHOOK_SECRET "Stripe webhook signing secret (whsec_...)" "" secret
  fi

  DOMAIN=${DOMAIN#https://}
  DOMAIN=${DOMAIN#http://}
  DOMAIN=${DOMAIN%/}
  [[ $DOMAIN =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$ ]] || die "Invalid or missing DOMAIN: '${DOMAIN:-}'"
  [[ ${PHOTOGRAPHER_EMAIL:-} =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] ||
    die "Invalid or missing PHOTOGRAPHER_EMAIL"
  [[ -n ${SMTP_HOST:-} ]] || die "SMTP_HOST is required so clients can receive sign-in codes"
  [[ $SMTP_PORT =~ ^[0-9]+$ && $PORT =~ ^[0-9]+$ && $MAX_UPLOAD_MB =~ ^[0-9]+$ ]] || die "Ports and sizes must be numbers"
  [[ $SMTP_SECURE == true || $SMTP_SECURE == false ]] || die "SMTP_SECURE must be true or false"
  if [[ $FEATURE_INVOICES == true ]]; then
    CURRENCY=${CURRENCY^^}
    [[ $CURRENCY =~ ^[A-Z]{3}$ ]] || die "CURRENCY must be a 3-letter code like CAD or USD"
    [[ $INVOICE_TAX_RATE =~ ^[0-9]+(\.[0-9]+)?$ ]] || die "INVOICE_TAX_RATE must be a number like 5 or 13"
  fi
  if [[ $FEATURE_PAYMENTS == true ]]; then
    [[ ${STRIPE_SECRET_KEY:-} =~ ^(sk|rk)_(live|test)_ ]] || die "STRIPE_SECRET_KEY must start with sk_live_ or sk_test_"
    [[ ${STRIPE_WEBHOOK_SECRET:-} == whsec_* ]] || die "STRIPE_WEBHOOK_SECRET must start with whsec_"
  fi

  # Keep the signing secret across reconfigures, or every photo link changes.
  FILE_URL_SECRET=${FILE_URL_SECRET:-${CURRENT_FILE_URL_SECRET:-$(openssl rand -base64 48 | tr -d '\n')}}

  local tmp
  tmp=$(mktemp)
  {
    echo "# Galleria configuration, written by deploy/install.sh. Restart after editing:"
    echo "#   sudo systemctl restart galleria"
    echo "NODE_ENV=production"
    echo "HOST=127.0.0.1"
    echo "PORT=$PORT"
    echo "APP_URL=https://$DOMAIN"
    echo "DATA_DIR=$DATA_DIR"
    echo "MAX_UPLOAD_MB=$MAX_UPLOAD_MB"
    echo "PHOTOGRAPHER_EMAIL=$(env_quote "$PHOTOGRAPHER_EMAIL")"
    echo "FILE_URL_SECRET=$(env_quote "$FILE_URL_SECRET")"
    echo "SMTP_HOST=$(env_quote "$SMTP_HOST")"
    echo "SMTP_PORT=$SMTP_PORT"
    echo "SMTP_SECURE=$SMTP_SECURE"
    echo "SMTP_USER=$(env_quote "${SMTP_USER:-}")"
    echo "SMTP_PASS=$(env_quote "${SMTP_PASS:-}")"
    echo "MAIL_FROM=$(env_quote "$MAIL_FROM")"
    echo
    echo "# Optional features"
    echo "FEATURE_INVOICES=$FEATURE_INVOICES"
    if [[ $FEATURE_INVOICES == true ]]; then
      echo "BUSINESS_NAME=$(env_quote "$BUSINESS_NAME")"
      echo "BUSINESS_DETAILS=$(env_quote "${BUSINESS_DETAILS:-}")"
      echo "CURRENCY=$CURRENCY"
      echo "INVOICE_TAX_RATE=$INVOICE_TAX_RATE"
      echo "INVOICE_TAX_LABEL=$(env_quote "$INVOICE_TAX_LABEL")"
    fi
    echo "FEATURE_PAYMENTS=$FEATURE_PAYMENTS"
    if [[ $FEATURE_PAYMENTS == true ]]; then
      echo "STRIPE_SECRET_KEY=$(env_quote "$STRIPE_SECRET_KEY")"
      echo "STRIPE_WEBHOOK_SECRET=$(env_quote "$STRIPE_WEBHOOK_SECRET")"
    fi
  } >"$tmp"
  install -m 0640 -o root -g "$APP_USER" "$tmp" "$ENV_FILE"
  rm -f "$tmp"
  log "Wrote $ENV_FILE"
}

# ---------------------------------------------------------------------------
# Build a new release

PREVIOUS_RELEASE=""
NEW_RELEASE=""

build_release() {
  # Only a real, existing release counts (tolerates a missing or broken "current" link).
  PREVIOUS_RELEASE=$(readlink -e "$INSTALL_DIR/current" 2>/dev/null || true)
  [[ -n $PREVIOUS_RELEASE && -d $PREVIOUS_RELEASE && $PREVIOUS_RELEASE == "$INSTALL_DIR/releases/"* ]] || PREVIOUS_RELEASE=""
  NEW_RELEASE="$INSTALL_DIR/releases/$(date +%Y%m%d-%H%M%S)"
  log "Building release $(basename "$NEW_RELEASE")"

  install -d -m 0755 -o "$APP_USER" -g "$APP_USER" "$NEW_RELEASE" "$NEW_RELEASE/.build-home"
  tar -C "$SRC_DIR" \
    --exclude=node_modules --exclude=dist --exclude=server/data --exclude='.env' --exclude='.DS_Store' \
    -cf - server client deploy | tar -C "$NEW_RELEASE" --no-same-owner --no-same-permissions -xf -
  # Don't inherit modes from the checkout (it may be private to whoever cloned it).
  chmod -R u=rwX,go=rX "$NEW_RELEASE"
  chown -R "$APP_USER:$APP_USER" "$NEW_RELEASE"

  # Build as the unprivileged app user, not root, so package install scripts can't touch the system.
  local as_app=(runuser -u "$APP_USER" -- env HOME="$NEW_RELEASE/.build-home" npm_config_cache="$NEW_RELEASE/.npm-cache"
    npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false)
  (cd "$NEW_RELEASE/client" && "${as_app[@]}" npm ci --loglevel=error && "${as_app[@]}" npm run build --silent)
  rm -rf "$NEW_RELEASE/client/node_modules"
  (cd "$NEW_RELEASE/server" && "${as_app[@]}" npm ci --loglevel=error && "${as_app[@]}" npm run build --silent &&
    "${as_app[@]}" npm prune --omit=dev --loglevel=error)
  rm -rf "$NEW_RELEASE/.npm-cache" "$NEW_RELEASE/.build-home"

  # The running service can read its code but not modify it.
  chown -R root:root "$NEW_RELEASE"
  chmod -R u=rwX,go=rX "$NEW_RELEASE"
  chmod 0755 "$NEW_RELEASE"/deploy/*.sh
}

activate_release() { # atomically point /opt/galleria/current at $1
  ln -sfn "$1" "$INSTALL_DIR/current.tmp"
  mv -Tf "$INSTALL_DIR/current.tmp" "$INSTALL_DIR/current"
}

prune_releases() {
  local current
  current=$(readlink -f "$INSTALL_DIR/current")
  # newest first; keep $KEEP_RELEASES, never delete the live one
  find "$INSTALL_DIR/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r |
    tail -n +$((KEEP_RELEASES + 1)) | while read -r rel; do
    [[ "$INSTALL_DIR/releases/$rel" == "$current" ]] || rm -rf "${INSTALL_DIR:?}/releases/$rel"
  done
}

# ---------------------------------------------------------------------------
# systemd

install_units() {
  log "Installing systemd units"
  local node_bin
  node_bin=$(command -v node)
  cat >/etc/systemd/system/galleria.service <<EOF
[Unit]
Description=Galleria private photo galleries
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$INSTALL_DIR/current/server
EnvironmentFile=$ENV_FILE
ExecStart=$node_bin dist/index.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
UMask=0027

# Hardening: the app can only write to its data directory.
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$DATA_DIR
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictSUIDSGID=true
RestrictRealtime=true
RestrictNamespaces=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
LockPersonality=true
CapabilityBoundingSet=
SystemCallArchitectures=native

[Install]
WantedBy=multi-user.target
EOF

  cat >/etc/systemd/system/galleria-backup.service <<EOF
[Unit]
Description=Back up Galleria database and photos

[Service]
Type=oneshot
Environment=DATA_DIR=$DATA_DIR BACKUP_DIR=$BACKUP_DIR KEEP_DAYS=14
ExecStart=$INSTALL_DIR/current/deploy/backup.sh
Nice=10
IOSchedulingClass=idle
EOF

  cat >/etc/systemd/system/galleria-backup.timer <<EOF
[Unit]
Description=Daily Galleria backup

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=30m
Persistent=true

[Install]
WantedBy=timers.target
EOF

  systemctl daemon-reload
  systemctl enable --quiet galleria.service galleria-backup.timer
  systemctl start galleria-backup.timer
}

# ---------------------------------------------------------------------------
# Caddy (HTTPS reverse proxy)

configure_caddy() {
  [[ $USE_CADDY == 1 ]] || return 0
  log "Configuring Caddy for https://$DOMAIN"
  install -d -m 0755 /etc/caddy/sites
  cat >/etc/caddy/sites/galleria.caddy <<EOF
# Managed by Galleria deploy/install.sh
$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:$PORT {
		# Uploads can be large; don't let the proxy time them out.
		transport http {
			read_timeout 10m
			write_timeout 10m
		}
	}
}
EOF
  local main=/etc/caddy/Caddyfile
  if [[ ! -f $main ]] || grep -q 'root \* /usr/share/caddy' "$main"; then
    # Stock welcome-page Caddyfile from the package: replace it.
    [[ -f $main ]] && cp "$main" "$main.orig"
    printf '# Site configs live in /etc/caddy/sites/\nimport /etc/caddy/sites/*.caddy\n' >"$main"
  elif ! grep -q 'import /etc/caddy/sites/\*.caddy' "$main"; then
    printf '\n# Added by Galleria deploy/install.sh\nimport /etc/caddy/sites/*.caddy\n' >>"$main"
  fi
  caddy validate --config "$main" --adapter caddyfile >/dev/null 2>&1 ||
    die "Caddy config is invalid: run 'caddy validate --config $main' to see why"
  systemctl enable --quiet caddy
  if systemctl is-active --quiet caddy; then systemctl reload caddy; else systemctl restart caddy; fi
  sleep 2
  if ! systemctl is-active --quiet caddy; then
    journalctl -u caddy -n 20 --no-pager >&2 || true
    die "Caddy failed to start (see the log above). The app itself is running on 127.0.0.1:$PORT."
  fi
}

configure_firewall() {
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then
    log "Opening ports 80 and 443 in ufw"
    ufw allow 80/tcp >/dev/null
    ufw allow 443/tcp >/dev/null
    ufw allow 443/udp >/dev/null # HTTP/3
  fi
}

# ---------------------------------------------------------------------------
# Start and verify

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

start_and_verify() {
  log "Starting Galleria"
  systemctl restart galleria
  if healthy; then
    log "Health check passed"
    return
  fi
  warn "Galleria did not become healthy. Recent logs:"
  journalctl -u galleria -n 40 --no-pager >&2 || true
  if [[ -n $PREVIOUS_RELEASE && -d $PREVIOUS_RELEASE && $PREVIOUS_RELEASE != "$NEW_RELEASE" ]]; then
    warn "Rolling back to $(basename "$PREVIOUS_RELEASE")"
    activate_release "$PREVIOUS_RELEASE"
    systemctl restart galleria
    if healthy; then warn "Rolled back; the previous version is running."; else warn "Rollback also failed."; fi
  fi
  die "Deployment failed. Fix the problem above (often $ENV_FILE) and run this script again."
}

summary() {
  local ip
  ip=$(hostname -I 2>/dev/null | awk '{print $1}')
  cat <<EOF

$(printf '\033[1;32m')Galleria is running.$(printf '\033[0m')

  Site:          https://$DOMAIN
  Sign in as:    $PHOTOGRAPHER_EMAIL
  Config:        $ENV_FILE
  Data:          $DATA_DIR   (database + photos)
  Backups:       $BACKUP_DIR (daily, 14 days; copy them off this server too)
  Logs:          journalctl -u galleria -f
  Update:        git pull && sudo $SRC_DIR/deploy/install.sh
  Restore:       sudo $INSTALL_DIR/current/deploy/restore.sh <backup>
  Invoicing:     ${FEATURE_INVOICES:-true}      Online payments: ${FEATURE_PAYMENTS:-false}

EOF
  if [[ ${FEATURE_PAYMENTS:-false} == true ]]; then
    echo "  Stripe webhook URL: https://$DOMAIN/payments/stripe/webhook"
    echo "  (events: checkout.session.completed, checkout.session.async_payment_succeeded)"
    echo
  fi
  if [[ $USE_CADDY == 1 ]]; then
    echo "  HTTPS certificates are issued automatically once $DOMAIN points to this server ($ip)"
    echo "  and ports 80/443 are reachable. Check progress with: journalctl -u caddy -f"
  else
    echo "  Caddy was skipped: proxy https://$DOMAIN to http://127.0.0.1:$PORT with your own web server."
  fi
  echo
}

main() {
  preflight
  install_packages
  create_user_and_dirs
  configure
  build_release
  activate_release "$NEW_RELEASE"
  install_units
  start_and_verify
  prune_releases
  configure_caddy
  configure_firewall
  summary
}

main
