#!/usr/bin/env bash
set -euo pipefail
tmp="$(mktemp -d)"
trap 'rm -f -- "$tmp/image" "$tmp/running" "$tmp/updates" "$tmp/restarts" "$tmp/summary"; rmdir -- "$tmp"' EXIT
export SIM_DIR="$tmp" GITHUB_STEP_SUMMARY="$tmp/summary"
export AZURE_RESOURCE_GROUP=rg AZURE_WEBAPP_NAME=app AZURE_ACR_NAME=registry AZURE_B1_DEPLOY_ENABLED=true
export GITHUB_SHA=next GITHUB_RUN_ID=42 GITHUB_RUN_ATTEMPT=1
export PREVIOUS='DOCKER|registry.azurecr.io/napoli-viva:old' REQUESTED='DOCKER|registry.azurecr.io/napoli-viva:next-42-1'

az() {
  case "$1 $2 $3" in
    'acr show -n') echo registry.azurecr.io ;;
    'acr login -n') ;;
    'webapp show -g') echo app.azurewebsites.net ;;
    'webapp config show') cat "$SIM_DIR/image" ;;
    'webapp config set')
      while [[ "$1" != --linux-fx-version ]]; do shift; done
      printf '%s\n' "$2" >> "$SIM_DIR/updates"
      printf '%s\n' "$2" > "$SIM_DIR/image"
      ;;
    'webapp restart -g')
      cat "$SIM_DIR/image" >> "$SIM_DIR/restarts"
      cp "$SIM_DIR/image" "$SIM_DIR/running"
      ;;
    *) echo "Unexpected Azure command: $*" >&2; return 1 ;;
  esac
}
curl() {
  case "$*" in
    */health) echo '{"ok":true}' ;;
    */release.json*)
      if [[ "$(cat "$SIM_DIR/running")" == "$PREVIOUS" ]]; then
        echo '{"commit":"old"}'
      elif [[ "$SCENARIO" == success ]]; then
        echo '{"commit":"next"}'
      else
        echo '{"commit":"unexpected"}'
      fi
      ;;
  esac
}
docker() { :; }
git() { printf '%s\trefs/heads/main\n' "$GITHUB_SHA"; }
sleep() { :; }
export -f az curl docker git sleep

run() {
  printf '%s\n' "$PREVIOUS" > "$SIM_DIR/image"
  printf '%s\n' "$PREVIOUS" > "$SIM_DIR/running"
  : > "$SIM_DIR/updates"
  : > "$SIM_DIR/restarts"
  SCENARIO="$1" bash infra/deploy.sh
}

run success
[[ "$(cat "$SIM_DIR/updates")" == "$REQUESTED" ]]
[[ "$(cat "$SIM_DIR/restarts")" == "$REQUESTED" ]]
if run rollback; then
  echo 'A mismatched production SHA must fail the deployment' >&2
  exit 1
fi
[[ "$(cat "$SIM_DIR/updates")" == "$REQUESTED"$'\n'"$PREVIOUS" ]]
[[ "$(cat "$SIM_DIR/restarts")" == "$REQUESTED"$'\n'"$PREVIOUS" ]]
[[ "$(cat "$SIM_DIR/running")" == "$PREVIOUS" ]]
