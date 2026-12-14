#!/usr/bin/env bash
# Run from a clean clone with Azure CLI, GitHub CLI and suitable permissions.
# Explicit opt-in because S1, ACR and Key Vault can incur recurring charges.
set -euo pipefail
: "${AZURE_SUBSCRIPTION_ID:?Set subscription ID}"
: "${AZURE_WEBAPP_NAME:?Set globally unique app name}"
: "${AZURE_ACR_NAME:?Set globally unique alphanumeric registry name}"
: "${AZURE_KEYVAULT_NAME:?Set globally unique vault name}"
: "${CONFIRM_AZURE_COSTS:?Set CONFIRM_AZURE_COSTS=yes after reviewing pricing}"
[[ "$CONFIRM_AZURE_COSTS" == yes ]] || { echo 'Cost consent required'; exit 1; }
rg="${AZURE_RESOURCE_GROUP:-rg-napoli-viva}"
location="${AZURE_LOCATION:-westeurope}"
app="$AZURE_WEBAPP_NAME"; acr="$AZURE_ACR_NAME"; vault="$AZURE_KEYVAULT_NAME"
repo=f-verg/napoli-viva
cd "$(dirname "$0")/.."
test -f Dockerfile
az account set --subscription "$AZURE_SUBSCRIPTION_ID"
gh auth status
variables="$(gh variable list --repo "$repo" --json name,value)"
if jq -e 'any(.[]; .name == "AZURE_B1_DEPLOY_ENABLED" and .value == "true")' <<<"$variables" >/dev/null; then
  echo 'Disable B1 automatic deployment before configuring the S1 connection.' >&2
  exit 1
fi
# Keep automatic deployment disabled until the Azure resources and trust are ready.
gh variable set AZURE_DEPLOY_ENABLED --repo "$repo" --body false
az group create -n "$rg" -l "$location" -o none
az acr create -g "$rg" -n "$acr" --sku Basic --admin-enabled false --role-assignment-mode rbac -o none
registry="$(az acr show -g "$rg" -n "$acr" --query loginServer -o tsv)"
acr_id="$(az acr show -g "$rg" -n "$acr" --query id -o tsv)"
az keyvault create -g "$rg" -n "$vault" -l "$location" --enable-rbac-authorization true -o none
vault_id="$(az keyvault show -g "$rg" -n "$vault" --query id -o tsv)"
az identity create -g "$rg" -n napoli-viva-runtime -l "$location" -o none
runtime_id="$(az identity show -g "$rg" -n napoli-viva-runtime --query id -o tsv)"
runtime_client="$(az identity show -g "$rg" -n napoli-viva-runtime --query clientId -o tsv)"
runtime_principal="$(az identity show -g "$rg" -n napoli-viva-runtime --query principalId -o tsv)"
assign_role() {
  local principal="$1" role="$2" scope="$3"
  if [[ "$(az role assignment list --assignee "$principal" --role "$role" --scope "$scope" --query 'length(@)' -o tsv)" == 0 ]]; then
    az role assignment create --assignee-object-id "$principal" --assignee-principal-type ServicePrincipal --role "$role" --scope "$scope" -o none
  fi
}
assign_role "$runtime_principal" AcrPull "$acr_id"
assign_role "$runtime_principal" 'Key Vault Secrets User' "$vault_id"
# Initial healthy image before the first slot swap. Use a clean clone; do not include local credentials.
az acr build -g "$rg" -r "$acr" -t napoli-viva:bootstrap .
az appservice plan create -g "$rg" -n plan-napoli-viva -l "$location" --is-linux --sku S1 -o none
if ! az webapp show -g "$rg" -n "$app" -o none 2>/dev/null; then
  az webapp create -g "$rg" -p plan-napoli-viva -n "$app" --container-image-name "$registry/napoli-viva:bootstrap" --assign-identity "$runtime_id" --acr-use-identity --acr-identity "$runtime_id" -o none
fi
if ! az webapp show -g "$rg" -n "$app" --slot staging -o none 2>/dev/null; then
  az webapp deployment slot create -g "$rg" -n "$app" --slot staging --configuration-source "$app" -o none
fi
for slot in production staging; do
  args=()
  [[ "$slot" == production ]] || args=(--slot "$slot")
  az webapp identity assign -g "$rg" -n "$app" "${args[@]}" --identities "$runtime_id" -o none
  site_id="$(az webapp show -g "$rg" -n "$app" "${args[@]}" --query id -o tsv)"
  az resource update --ids "$site_id" --set properties.httpsOnly=true properties.keyVaultReferenceIdentity="$runtime_id" -o none
  az webapp config set -g "$rg" -n "$app" "${args[@]}" --always-on true --generic-configurations "{\"acrUseManagedIdentityCreds\":true,\"acrUserManagedIdentityID\":\"$runtime_client\",\"healthCheckPath\":\"/health\"}" -o none
  az webapp config appsettings set -g "$rg" -n "$app" "${args[@]}" --settings WEBSITES_PORT=8000 PORT=8000 WEBSITES_ENABLE_APP_SERVICE_STORAGE=false WEBSITE_WARMUP_PATH=/health WEBSITE_WARMUP_STATUSES=200 WEBSITE_SWAP_WARMUP_PING_PATH=/health WEBSITE_SWAP_WARMUP_PING_STATUSES=200 -o none
  az webapp config container set -g "$rg" -n "$app" "${args[@]}" --container-image-name "$registry/napoli-viva:bootstrap" --container-registry-url "https://$registry" -o none
done
# Separate, secretless CI identity. Exact main branch subject, not a wildcard.
az identity create -g "$rg" -n napoli-viva-github -l "$location" -o none
client="$(az identity show -g "$rg" -n napoli-viva-github --query clientId -o tsv)"
principal="$(az identity show -g "$rg" -n napoli-viva-github --query principalId -o tsv)"
tenant="$(az account show --query tenantId -o tsv)"
az identity federated-credential create -g "$rg" --identity-name napoli-viva-github -n github-main --issuer https://token.actions.githubusercontent.com --subject "repo:$repo:ref:refs/heads/main" --audiences api://AzureADTokenExchange -o none
app_id="$(az webapp show -g "$rg" -n "$app" --query id -o tsv)"
assign_role "$principal" AcrPush "$acr_id"
assign_role "$principal" Reader "$acr_id"
assign_role "$principal" 'Website Contributor' "$app_id"
for pair in "AZURE_RESOURCE_GROUP=$rg" "AZURE_WEBAPP_NAME=$app" "AZURE_ACR_NAME=$acr" "AZURE_CLIENT_ID=$client" "AZURE_TENANT_ID=$tenant" "AZURE_SUBSCRIPTION_ID=$AZURE_SUBSCRIPTION_ID"; do
  gh variable set "${pair%%=*}" --repo "$repo" --body "${pair#*=}"
done
for slot in production staging; do
  args=(); [[ "$slot" == production ]] || args=(--slot "$slot")
  host="$(az webapp show -g "$rg" -n "$app" "${args[@]}" --query defaultHostName -o tsv)"
  curl --retry 24 --retry-delay 10 --retry-all-errors --max-time 10 -fsS "https://$host/health" | jq -e '.ok == true'
  echo "$slot: https://$host"
done
echo 'Azure resources created. Review and merge the CI/CD PR, then enable deployment:'
echo "gh variable set AZURE_DEPLOY_ENABLED --repo $repo --body true"
echo "gh workflow run ci.yml --repo $repo --ref main"
