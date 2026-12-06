#!/usr/bin/env bash
# Build with canary values for the GitLab token and every server secret, then fail if any
# of them, the GitLab token header name, or a server secret's variable name ends up in what
# the browser can download: the client bundle (.next/static) and the prerendered pages and
# payloads (.next/server/app/**/*.html, *.rsc, *.body).
#
#   SKIP_BUILD=1 scripts/check-client-bundle.sh   # scan an existing build (names only;
#                                                  # canary values need a fresh build)
set -euo pipefail

STATIC_DIR=".next/static"
PRERENDER_DIR=".next/server/app"

# Server-only variables. Their names must not appear in client JavaScript (that would mean
# server code was bundled for the browser) and their values must appear nowhere public.
SECRET_NAMES=(TOKEN_ENCRYPTION_KEY SESSION_SECRET DATABASE_URL REDIS_PASSWORD REDIS_URL GITLAB_WEBHOOK_SECRET)

rand_hex() {
  openssl rand -hex "$1" 2>/dev/null || od -An -tx1 -N "$1" /dev/urandom | tr -d ' \n'
}

TOKEN_CANARY="canary-$(rand_hex 8)"
SESSION_CANARY="canarysession$(rand_hex 16)"
KEY_CANARY="$(rand_hex 32)" # 64 hex chars, the format TOKEN_ENCRYPTION_KEY expects
DB_CANARY="canarydb$(rand_hex 8)"
REDIS_CANARY="canaryredis$(rand_hex 8)"
WEBHOOK_CANARY="canarywebhook$(rand_hex 8)"
CANARIES=("$TOKEN_CANARY" "$SESSION_CANARY" "$KEY_CANARY" "$DB_CANARY" "$REDIS_CANARY" "$WEBHOOK_CANARY")

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  rm -rf .next
  GITLAB_TOKEN="$TOKEN_CANARY" \
    NEXT_PUBLIC_GITLAB_TOKEN="$TOKEN_CANARY" \
    SESSION_SECRET="$SESSION_CANARY" \
    TOKEN_ENCRYPTION_KEY="$KEY_CANARY" \
    DATABASE_URL="postgresql://canary:${DB_CANARY}@127.0.0.1:5432/canary?schema=public" \
    REDIS_PASSWORD="$REDIS_CANARY" \
    REDIS_URL="redis://:${REDIS_CANARY}@127.0.0.1:6379" \
    GITLAB_WEBHOOK_SECRET="$WEBHOOK_CANARY" \
    npm run build >/dev/null
fi

for dir in "$STATIC_DIR" "$PRERENDER_DIR"; do
  if [[ ! -d "$dir" ]]; then
    echo "error: $dir not found; run the build first" >&2
    exit 2
  fi
done

failed=0

report() {
  echo "error: $1:" >&2
  echo "$2" >&2
  failed=1
}

# Secret names and the GitLab token header in client JavaScript.
names_re="PRIVATE-TOKEN|$(IFS='|'; echo "${SECRET_NAMES[*]}")"
if matches=$(grep -rlE "$names_re" "$STATIC_DIR"); then
  report "server secret names or the PRIVATE-TOKEN header found in the client bundle" "$matches"
fi

# Canary values anywhere the browser can fetch.
values_re="$(IFS='|'; echo "${CANARIES[*]}")"
if matches=$(grep -rlE "$values_re" "$STATIC_DIR"); then
  report "secret values found in the client bundle" "$matches"
fi
if matches=$(grep -rlE --include='*.html' --include='*.rsc' --include='*.body' "$values_re" "$PRERENDER_DIR"); then
  report "secret values found in prerendered pages" "$matches"
fi

if [[ "$failed" != 0 ]]; then
  exit 1
fi

echo "client bundle clean: no GitLab token, PRIVATE-TOKEN header or server secret in $STATIC_DIR or prerendered output"
