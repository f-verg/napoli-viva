#!/usr/bin/env bash
# Executed only by the authenticated main-branch deployment job.
set -euo pipefail
: "${AZURE_RESOURCE_GROUP:?}" "${AZURE_WEBAPP_NAME:?}" "${AZURE_ACR_NAME:?}" "${GITHUB_SHA:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}"
rg="$AZURE_RESOURCE_GROUP"; app="$AZURE_WEBAPP_NAME"; acr="$AZURE_ACR_NAME"
registry="$(az acr show -n "$acr" --query loginServer -o tsv)"
image="$registry/napoli-viva:$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
production="$(az webapp show -g "$rg" -n "$app" --query defaultHostName -o tsv)"
test -n "$registry"
test -n "$production"

publish() {
  az acr login -n "$acr"
  docker tag napoli-viva:ci "$image"
  docker push "$image"
}

health() { curl --max-time 10 -fsS "https://$1/health" | jq -e '.ok == true' >/dev/null; }
release() { curl --max-time 10 -fsS "https://$1/release.json?run=$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" | jq -er '.commit'; }
wait_release() {
  local host="$1" expected="$2" attempt
  for ((attempt=1; attempt<=36; attempt++)); do
    if health "$host" &&
      { [[ -z "$expected" ]] || [[ "$(release "$host" 2>/dev/null || true)" == "$expected" ]]; } &&
      curl --max-time 10 -fsS "https://$host/" -o /dev/null &&
      curl --max-time 10 -fsS "https://$host/app.js" -o /dev/null; then
      return 0
    fi
    sleep 10
  done
  return 1
}

configured_image() {
  az webapp config show -g "$rg" -n "$app" --query linuxFxVersion -o tsv
}

activate_b1_image() {
  az webapp config set -g "$rg" -n "$app" --linux-fx-version "$1" -o none &&
    az webapp restart -g "$rg" -n "$app" -o none
}

report_deployed() {
  printf '### Deployed\nhttps://%s\n\nImage: `%s`\n' "$production" "$image" >> "$GITHUB_STEP_SUMMARY"
}

if [[ "${AZURE_B1_DEPLOY_ENABLED:-}" == true ]]; then
  # Capture the previous image before mutating production. The first manual release has no SHA endpoint.
  previous="$(configured_image)"
  [[ "$previous" == "DOCKER|$registry/napoli-viva:"* ]] || { echo "::error::Production is not using the expected registry and image."; exit 1; }
  health "$production" || { echo "::error::Production is unhealthy before deployment; no image was changed."; exit 1; }
  old_release="$(release "$production" 2>/dev/null || true)"
  publish
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
  if [[ "$(configured_image)" != "$previous" ]]; then
    echo "::error::Production image changed during publishing. No update was attempted."
    exit 1
  fi
  requested="DOCKER|$image"
  # Saving the new image can leave the B1 worker serving the old container.
  if activate_b1_image "$requested" && wait_release "$production" "$GITHUB_SHA"; then
    report_deployed
    exit 0
  fi
  echo "::error::Production did not serve the expected release."
  if [[ "$(configured_image)" != "$requested" ]]; then
    echo "::error::Production does not report the requested image. Check the site; no rollback was attempted."
    exit 1
  fi
  activate_b1_image "$previous"
  wait_release "$production" "$old_release" || { echo "::error::Rollback could not be verified."; exit 1; }
  echo "::warning::Previous production image restored; deployment marked failed."
  exit 1
fi

staging="$(az webapp show -g "$rg" -n "$app" --slot staging --query defaultHostName -o tsv)"
test -n "$staging"
publish
old_release="$(release "$production" 2>/dev/null || true)"
old_healthy=false
if health "$production"; then old_healthy=true; fi
az webapp config container set -g "$rg" -n "$app" --slot staging --container-image-name "$image" --container-registry-url "https://$registry" -o none
if ! wait_release "$staging" "$GITHUB_SHA"; then
  echo "::error::Staging did not serve the expected release. Production was not changed."
  exit 1
fi
# Recheck HEAD after warmup; a more recent push should supersede this release.
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
if ! az webapp deployment slot swap -g "$rg" -n "$app" --slot staging --target-slot production -o none; then
  echo "::error::Swap returned an error. Inspect both slots; no blind reverse swap was attempted."
  exit 1
fi
if wait_release "$production" "$GITHUB_SHA"; then
  report_deployed
  exit 0
fi
echo "::error::Production verification failed after swap."
if [[ "$old_healthy" != true ]]; then
  echo "::error::No previously healthy production to restore; manual intervention required."
  exit 1
fi
# A completed swap leaves the previous production image in staging.
# Verify it before rolling back, to avoid swapping to an unrelated image.
if [[ -n "$old_release" ]]; then
  wait_release "$staging" "$old_release" || { echo "::error::Previous release not healthy in staging; manual rollback required."; exit 1; }
else
  health "$staging" || { echo "::error::Bootstrap release not healthy in staging; manual rollback required."; exit 1; }
fi
az webapp deployment slot swap -g "$rg" -n "$app" --slot staging --target-slot production -o none
if [[ -n "$old_release" ]]; then
  wait_release "$production" "$old_release" || { echo "::error::Rollback could not be verified."; exit 1; }
else
  health "$production" || { echo "::error::Bootstrap rollback could not be verified."; exit 1; }
fi
echo "::warning::Previous production restored; deployment marked failed."
exit 1
