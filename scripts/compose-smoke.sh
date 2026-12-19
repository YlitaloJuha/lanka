#!/bin/sh
# A separate Compose project and a fresh named volume, even in a checkout with a live .env.
set -eu
cd "$(dirname "$0")/.."
temporary=$(mktemp -d /tmp/lanka-smoke-XXXXXXXX)
project=$(basename "$temporary" | tr A-Z a-z)
export LANKA_HOST_URL=https://lanka.example.com LANKA_HOST_WEB_ADMIN=1 LANKA_HOST_DOWNLOAD_URL=
export LANKA_HOST_PASSWORDS=1
export LANKA_HOST_HTTP_PORT=0 LANKA_BUILD_CONTEXT=.
file=compose.yaml
if [ -n "${LANKA_HOST_IMAGE:-}" ]; then
  file=compose.image.yaml
fi
if [ "${1:-}" = ssh ]; then
  export LANKA_HOST_URL=http://127.0.0.1:3400
fi
authority=${LANKA_HOST_URL#*://}
compose() { docker compose --env-file /dev/null -p "$project" -f "$file" "$@"; }
cleanup() {
  compose down --volumes --rmi local
  rmdir "$temporary"
}
trap cleanup EXIT
if [ "$file" = compose.yaml ]; then
  compose build
fi
compose up --pull never --wait --wait-timeout 90
test "$(compose exec -T lanka id -u)" = 10001
case "$(compose port lanka 3400)" in
  127.0.0.1:*) ;;
  *) echo 'Expected a loopback-only host port' >&2; exit 1 ;;
esac
admin_page() {
  compose exec -T lanka curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' -H "Host: $authority" -H "Origin: $LANKA_HOST_URL" "http://127.0.0.1:3400/admin/$1"
}
test "$(admin_page '')" = 200
test "$(admin_page api/context)" = 401
compose exec -T lanka curl -fsS --noproxy '*' -H "Host: $authority" http://127.0.0.1:3400/ | grep -q 'Request access'
compose exec -T lanka curl -fsS --noproxy '*' -H "Host: $authority" -H "Origin: $LANKA_HOST_URL" \
  -H 'Content-Type: application/json' --data '{"name":"Test","email":"test@example.test"}' http://127.0.0.1:3400/api/access-requests | grep -q '"ok":true'
compose exec -T lanka lanka-host admin-link >/dev/null
compose exec -T lanka lanka-host first-admin Ann --team Pilot >/dev/null
compose exec -T lanka lanka-host teams invite Pilot --uses 1 >/dev/null
snapshot=$(compose exec -T lanka lanka-host backup run | awk '/^Backed up to host-/ {print $4}')
test -n "$snapshot"
compose exec -T lanka lanka-host teams create AfterSnapshot
compose up --pull never --force-recreate --wait --wait-timeout 90
compose exec -T lanka lanka-host teams members Pilot | grep -F Ann
compose exec -T lanka lanka-host backup list | grep -F "$snapshot"
compose exec -T lanka lanka-host teams list | grep -F AfterSnapshot
compose stop lanka
compose run --rm --no-deps -T lanka backup restore "$snapshot"
compose up --pull never --wait --wait-timeout 90
compose exec -T lanka lanka-host teams members Pilot | grep -F Ann
teams=$(compose exec -T lanka lanka-host teams list)
case "$teams" in
  *AfterSnapshot*) echo 'Restore kept a team created after the snapshot' >&2; exit 1 ;;
esac
echo 'Restart and offline restore passed.'
