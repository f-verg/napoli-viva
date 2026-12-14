# Azure deployment

## Existing B1 deployment

The [Bicep setup](../README.md#azure-provisioning-single-b1-instance) uses one B1 instance and has no staging slot. Do not run `bootstrap.sh` for this path. To connect an existing B1 site, run the following from the repository with Bash, `az`, `gh`, and `jq` installed and signed in to the intended accounts. The Azure account needs permission to create a federated managed identity and assign roles; the GitHub account needs permission to write repository variables.

```bash
export AZURE_SUBSCRIPTION_ID='YOUR-SUBSCRIPTION-ID'
export AZURE_RESOURCE_GROUP='YOUR-EXISTING-RESOURCE-GROUP'
export AZURE_WEBAPP_NAME='YOUR-EXISTING-B1-APP'
export AZURE_ACR_NAME='YOUR-EXISTING-REGISTRY'
bash infra/connect-b1.sh
```

The connection script does not change the app or enable deployment. It grants the GitHub `main` branch access to push to the selected registry and update the selected site using OIDC, without a client secret. It reads the repository's OIDC subject configuration so Azure trusts the exact subject, including immutable GitHub IDs where enabled. If Azure login reports `AADSTS700213`, compare the failed job's issuer, subject and audience with the Azure federated credential before retrying. Once the workflow is on `main`, leave `AZURE_DEPLOY_ENABLED` unset or false and opt in:

```bash
gh variable set AZURE_B1_DEPLOY_ENABLED --repo f-verg/napoli-viva --body true
gh workflow run ci.yml --repo f-verg/napoli-viva --ref main
```

Successful CI runs on `main` now push the tested image to ACR, update production directly, and restart the B1 worker to load it. This can briefly interrupt the app. The workflow verifies health and the exact Git SHA, then attempts to restore the previous image and restart if verification fails. Keep previous images in ACR for rollback. To pause automatic releases, set `AZURE_B1_DEPLOY_ENABLED=false`; existing Azure resources and the running image stay in place.

## Standard S1 with staging

This directory contains a one-time Azure CLI provisioning script and the deployment script used by GitHub Actions. Azure resources are NOT created by merging the PR. The workflow will run CI normally and skip deployment until `AZURE_DEPLOY_ENABLED=true`. No Azure subscription credentials have been committed.

## Architecture and cost

One dedicated Linux App Service Standard S1 plan with production and staging slots, Basic ACR, a Standard Key Vault (RBAC), and two user-assigned managed identities. The staging slot shares plan capacity; this is not a free deployment. Review current regional prices and your subscription budget before running. Standard or higher is required for slots. Azure resources are created in West Europe by default. Change the region if necessary. The scripts assume Azure public cloud and a classic (non-sidecar) Linux container configuration.

## One-time setup

From a clean local clone of this branch (or main after merge), with Bash, Azure CLI, GitHub CLI, jq and curl installed, authenticate with `az login` and `gh auth login`. You need permission to create resources, assign Azure roles (e.g. Owner or equivalent scoped permissions), create managed identities, run ACR builds, and set repository Actions variables. Use a dedicated resource group and globally unique names. Run only after reviewing costs; the example values below are placeholders.

```bash
export AZURE_SUBSCRIPTION_ID='YOUR-SUBSCRIPTION-ID'
export AZURE_WEBAPP_NAME='napoli-viva-YOUR-UNIQUE-SUFFIX'
export AZURE_ACR_NAME='napolivivaYOURUNIQUESUFFIX'
export AZURE_KEYVAULT_NAME='napoli-viva-YOUR-SUFFIX'
export AZURE_RESOURCE_GROUP='rg-napoli-viva'
export AZURE_LOCATION='westeurope'
export CONFIRM_AZURE_COSTS=yes
bash infra/bootstrap.sh
```

The script provisions Azure, builds an initial image in ACR and checks both slots. It registers a GitHub OIDC identity restricted to the exact `f-verg/napoli-viva` main branch; grants that identity ACR push/read and Website Contributor on this specific site only; grants a separate runtime identity ACR pull and Key Vault Secrets User on this vault. No long-lived Azure client secret or registry password is needed. It sets GitHub Actions variables, but leaves deployment disabled. If provisioning fails, inspect Azure before retrying: this script is for a dedicated new deployment, not a general-purpose reconciler; rerunning resets both slot images to bootstrap. Never rerun it against a live deployment without reviewing its effects.

After merging the workflow into main and confirming both health endpoints:

```bash
gh variable set AZURE_DEPLOY_ENABLED --repo f-verg/napoli-viva --body true
gh workflow run ci.yml --repo f-verg/napoli-viva --ref main
```

GitHub Actions runs tests, validates JS and shell syntax, builds and smoke-tests the image, transfers the exact tested image to the deployment job, publishes a unique tag, configures staging and verifies health plus the expected Git SHA in /release.json. Only then does it swap staging into production, verify the release again and attempt to restore the previous healthy version if production verification fails. Staging failure never swaps. If Azure reports an ambiguous swap failure or no healthy previous release is available, the workflow stops for manual investigation instead of guessing. Deployment jobs are serialized, and older runs are rejected before publishing and again before swapping. Do not separately enable ACR webhooks or App Service auto-swap.

## Configure data provider credentials

The vault is created but no provider secrets are populated automatically. Use the Azure Portal Key Vault Secrets UI to add authorized credentials (e.g. `ais-bearer-token`) and App Service Configuration to reference them. Set an application setting named `AIS_BEARER_TOKEN` to `@Microsoft.KeyVault(SecretUri=https://YOUR-VAULT.vault.azure.net/secrets/ais-bearer-token/)`. Mark it as a deployment slot setting, and configure both slots as appropriate. For nonsecret settings (e.g. `BUSONE_ENABLED`, `BUSONE_USE`, `GPS_URL`, `WEATHER_ENABLED`, `AIS_GEOJSON_URL`, `AIS_SOURCE_NAME`), use App Service settings, reviewing provider terms first. Treat `BUSONE_CLIENT` contact identity as private. Both slots can read the same vault with their shared runtime identity; for stronger environment isolation, use separate vaults and identities. Staging is public by default for GitHub-hosted runner smoke tests; do not expose sensitive endpoints there.

## Operations

- GitHub Actions: https://github.com/f-verg/napoli-viva/actions
- Disable automatic deploy with the repository variable `AZURE_DEPLOY_ENABLED=false`.
- On a failed swap inspect the production and staging default hostnames, their /health and /release.json endpoints, and Azure container logs. The previous healthy image is normally in staging until the next deployment. After checking, swap back using `az webapp deployment slot swap -g "$AZURE_RESOURCE_GROUP" -n "$AZURE_WEBAPP_NAME" --slot staging --target-slot production`.
- Retain previous images in ACR for rollback. Configure monitoring and budget alerts in Azure; this repo does not provision Application Insights or a budget.
- /health is process liveness, not transport availability. Smoke checks cover the release marker and static endpoints, not browser rendering or live third-party feeds. Before announcing the site, test mobile rendering and verify upstream permissions and freshness.
- Delete the dedicated resource group to remove Azure resources and stop ongoing plan charges if you abandon the deployment; Key Vault soft-delete may retain the name. Remove Actions variables separately.

References: [App Service containers](https://learn.microsoft.com/azure/app-service/configure-custom-container), [OIDC authentication](https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect), [deployment slots](https://learn.microsoft.com/azure/app-service/deploy-staging-slots), [Key Vault references](https://learn.microsoft.com/azure/app-service/app-service-key-vault-references).
