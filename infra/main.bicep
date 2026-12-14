targetScope = 'subscription'

param location string = 'westeurope'
param environmentName string = 'napoli-viva-${uniqueString(subscription().id)}'
param resourceGroupName string = 'rg-${environmentName}'
param appServicePlanName string = 'asp-${environmentName}'
param appServiceName string = 'app-${environmentName}'
param registryName string = 'cr${replace(environmentName, '-', '')}'
param workspaceName string = 'log-${environmentName}'
param sessionId string
param deployedBy string
param createdAt string
param imageTag string

@description('First deploy the registry, build the image, then redeploy with this enabled.')
param deployApplication bool = false

var tags = {
  'app-onboard-skill': 'true'
  'app-onboard-session-id': sessionId
  'created-at': createdAt
  environment: environmentName
  'deployed-by': deployedBy
}

resource resourceGroup 'Microsoft.Resources/resourceGroups@2023-07-01' = {
  name: resourceGroupName
  location: location
  tags: tags
}

module resources './resources.bicep' = {
  name: 'napoli-viva-resources'
  scope: resourceGroup
  params: {
    location: location
    tags: tags
    appServicePlanName: appServicePlanName
    appServiceName: appServiceName
    registryName: registryName
    workspaceName: workspaceName
    imageTag: imageTag
    deployApplication: deployApplication
  }
}

output resourceGroupId string = resourceGroup.id
output containerRegistryName string = resources.outputs.containerRegistryName
output registryLoginServer string = resources.outputs.registryLoginServer
output appUrl string = resources.outputs.appUrl
output resourceIds array = resources.outputs.resourceIds
