# Updates the single-IP CIDR allowed on CricEco Dev RDS Security Group when your ISP IP changes.
param(
  [string]$Profile = "criceco"
)

$ErrorActionPreference = "Stop"
$ip = (Invoke-RestMethod -Uri "https://checkip.amazonaws.com").Trim()
$cidr = "$ip/32"
Write-Host "Detected public IP: $cidr"

$cdkJsonPath = Join-Path $PSScriptRoot "..\infra\cdk\cdk.json"
$cdkJson = Get-Content $cdkJsonPath -Raw | ConvertFrom-Json
$cdkJson.context.devAllowedCidr = $cidr
$cdkJson | ConvertTo-Json -Depth 10 | Set-Content $cdkJsonPath -Encoding UTF8

Push-Location (Join-Path $PSScriptRoot "..\infra\cdk")
try {
  & ..\..\node_modules\.bin\tsc.cmd -p tsconfig.json
  & ..\..\node_modules\.bin\cdk.cmd deploy CricEcoDatabaseDevStack --require-approval never --profile $Profile
} finally {
  Pop-Location
}
