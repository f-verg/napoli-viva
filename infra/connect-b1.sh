#!/usr/bin/env bash
# Connect GitHub Actions to an existing B1 site; does not change its running image.
set -euo pipefail
: "${AZURE_SUBSCRIPTION_ID:?Set subscription ID}"
: "${AZURE_RESOURCE_GROUP:?Set resource group}"
: "${AZURE_WEBAPP_NAME:?Set the existing B1 app name}"
: "${AZURE_ACR_NAME:?Set the existing registry name}"
repo=f-verg/napoli-viva
rg="$AZURE_RESOURCE_GROUP"; app="$AZURE_WEBAPP_NAME"; acr="$AZURE_ACR_NAME"
identity=napoli-viva-b1-github
issuer=https://token.actions.githubusercontent.com
audience=api://AzureADTokenExchange

azs() { az "$@" --subscription "$AZURE_SUBSCRIPTION_ID"; }
variables="$(gh variable list --repo "$repo" --json name,value)"
if jq -e 'any(.[]; (.name == "AZURE_DEPLOY_ENABLED" or .name == "AZURE_B1_DEPLOY_ENABLED") and .value == "true")' <<<"$variables" >/dev/null; then
  echo 'Disable automatic deployment before changing its connection.' >&2
  exit 1
fi
oidc="$(gh api "repos/$repo/actions/oidc/customization/sub")"
subject="$(jq -er --arg legacy "repo:$repo" '
  if .use_default != true then error("Expected GitHub default OIDC subject settings")
  elif (.sub_claim_prefix // "") != "" then .sub_claim_prefix
  elif .use_immutable_subject == true then error("Missing immutable GitHub OIDC subject prefix")
  else $legacy end | . + ":ref:refs/heads/main"
' <<<"$oidc")"

site="$(azs webapp show -g "$rg" -n "$app" -o json)"
app_id="$(jq -er .id <<<"$site")"
plan_id="$(jq -er .appServicePlanId <<<"$site")"
sku="$(azs resource show --ids "$plan_id" --query sku.name -o tsv)"
[[ "$sku" == B1 ]] || { echo "Expected a B1 site, got $sku" >&2; exit 1; }
registry="$(azs acr show -g "$rg" -n "$acr" -o json)"
acr_id="$(jq -er .id <<<"$registry")"
login_server="$(jq -er .loginServer <<<"$registry")"
config="$(azs webapp config show -g "$rg" -n "$app" -o json)"
jq -e --arg prefix "DOCKER|$login_server/napoli-viva:" \
  '.acrUseManagedIdentityCreds and (.linuxFxVersion | startswith($prefix))' <<<"$config" >/dev/null ||
  { echo 'Site is not configured for managed-identity pulls from the selected registry.' >&2; exit 1; }

tenant="$(azs account show --query tenantId -o tsv)"
identity_json="$(azs identity create -g "$rg" -n "$identity" -o json)"
client="$(jq -er .clientId <<<"$identity_json")"
principal="$(jq -er .principalId <<<"$identity_json")"
credentials="$(azs identity federated-credential list -g "$rg" --identity-name "$identity" -o json)"
if jq -e 'any(.[]; .name == "github-main")' <<<"$credentials" >/dev/null; then
  jq -e --arg issuer "$issuer" --arg subject "$subject" --arg audience "$audience" \
    'any(.[]; .name == "github-main" and .issuer == $issuer and .subject == $subject and .audiences == [$audience])' \
    <<<"$credentials" >/dev/null || { echo 'Existing GitHub federation does not match the current main-branch subject. Review and update it before enabling deployment.' >&2; exit 1; }
else
  azs identity federated-credential create -g "$rg" --identity-name "$identity" -n github-main \
    --issuer "$issuer" --subject "$subject" --audiences "$audience" -o none
fi

assign_role() {
  local role="$1" scope="$2" count
  count="$(azs role assignment list --scope "$scope" --role "$role" --fill-principal-name false \
    --query "length([?principalId=='$principal'])" -o tsv)"
  if [[ "$count" == 0 ]]; then
    azs role assignment create --assignee-object-id "$principal" --assignee-principal-type ServicePrincipal \
      --role "$role" --scope "$scope" -o none
  fi
}
assign_role AcrPush "$acr_id"
assign_role Reader "$acr_id"
assign_role 'Website Contributor' "$app_id"

for pair in "AZURE_RESOURCE_GROUP=$rg" "AZURE_WEBAPP_NAME=$app" "AZURE_ACR_NAME=$acr" \
  "AZURE_CLIENT_ID=$client" "AZURE_TENANT_ID=$tenant" "AZURE_SUBSCRIPTION_ID=$AZURE_SUBSCRIPTION_ID"; do
  gh variable set "${pair%%=*}" --repo "$repo" --body "${pair#*=}"
done
echo 'B1 deployment is connected but disabled. Enable AZURE_B1_DEPLOY_ENABLED only after the workflow is on main.'
