#!/usr/bin/env bash
# Start the built app in production mode and check it serves what a real deploy needs.
# Used by CI; run it locally after building:
#   (cd client && npm run build) && (cd server && npm run build) && ./deploy/smoke-test.sh
set -euo pipefail

APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
PORT=${PORT:-4099}
BASE="http://127.0.0.1:$PORT"
DATA_DIR=$(mktemp -d)
LOG="$DATA_DIR/server.log"

cleanup() {
  [[ -n ${pid:-} ]] && kill "$pid" 2>/dev/null && wait "$pid" 2>/dev/null
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  echo "--- server log ---" >&2
  cat "$LOG" >&2
  exit 1
}

[[ -f $APP_DIR/server/dist/index.js ]] || fail "server not built (cd server && npm run build)"
[[ -f $APP_DIR/client/dist/index.html ]] || fail "client not built (cd client && npm run build)"

# Production refuses to start without its required settings.
if (cd "$APP_DIR/server" && env -i PATH="$PATH" NODE_ENV=production DATA_DIR="$DATA_DIR" node dist/index.js) >"$LOG" 2>&1; then
  fail "started in production without required config"
fi
grep -q 'Refusing to start' "$LOG" || fail "missing-config error not reported"
echo "ok   refuses to start without required config"

# Turning on online payments in production without Stripe keys must also stop it.
if (cd "$APP_DIR/server" && env -i PATH="$PATH" NODE_ENV=production DATA_DIR="$DATA_DIR" \
  PHOTOGRAPHER_EMAIL=photographer@example.com FILE_URL_SECRET=smoke-test-secret-0123456789-0123456789 \
  APP_URL=https://galleria.example SMTP_HOST=localhost FEATURE_PAYMENTS=true node dist/index.js) >"$LOG" 2>&1; then
  fail "started with payments on but no Stripe keys"
fi
grep -q 'STRIPE_SECRET_KEY' "$LOG" || fail "missing Stripe key not reported"
echo "ok   refuses payments without Stripe keys"

(
  cd "$APP_DIR/server"
  exec env -i PATH="$PATH" NODE_ENV=production PORT="$PORT" DATA_DIR="$DATA_DIR" \
    PHOTOGRAPHER_EMAIL=photographer@example.com \
    FILE_URL_SECRET=smoke-test-secret-0123456789-0123456789 \
    APP_URL=https://galleria.example SMTP_HOST=localhost \
    node dist/index.js
) >"$LOG" 2>&1 &
pid=$!

for _ in $(seq 1 30); do
  curl -fsS "$BASE/healthz" >/dev/null 2>&1 && break
  kill -0 "$pid" 2>/dev/null || fail "server exited during start-up"
  sleep 0.5
done
[[ $(curl -fsS "$BASE/healthz") == '{"ok":true}' ]] || fail "/healthz not ok"
echo "ok   /healthz"

headers=$(curl -fsS -D - -o /dev/null "$BASE/shoots/some-id")
grep -qi '^content-security-policy:' <<<"$headers" || fail "web app served without a CSP"
grep -qi '^strict-transport-security:' <<<"$headers" || fail "no HSTS header in production"
curl -fsS "$BASE/shoots/some-id" | grep -q '<div id="root">' || fail "client-side route did not serve the app"
echo "ok   serves the web app with security headers"

asset=$(cd "$APP_DIR/client/dist" && find assets -name '*.js' | head -1)
curl -fsS -D - -o /dev/null "$BASE/$asset" | grep -qi '^cache-control: public, max-age=31536000, immutable' ||
  fail "built assets not cached as immutable"
echo "ok   caches built assets"

introspection=$(curl -sS -H 'content-type: application/json' -d '{"query":"{ __schema { types { name } } }"}' "$BASE/graphql")
grep -q '__schema' <<<"$introspection" && ! grep -q '"errors"' <<<"$introspection" && fail "GraphQL introspection is enabled"
echo "ok   GraphQL introspection disabled"

[[ $(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/upload") == 403 ]] || fail "anonymous upload not refused"
echo "ok   refuses anonymous uploads"

grep -q "listening on 127.0.0.1:$PORT" "$LOG" || fail "not listening on localhost only"
echo "ok   listens on localhost only"

kill -TERM "$pid"
wait "$pid" || fail "did not shut down cleanly on SIGTERM"
pid=
echo "ok   shuts down cleanly"
echo "Smoke test passed."
