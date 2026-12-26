<#
.SYNOPSIS
  Restores the full CricEco Grounds AWS runtime (RDS PostgreSQL 17 from latest manual snapshot,
  ALB, ECS Fargate 256/512, EventBridge 1-min worker, and live CloudFront API routing) in ~8-10 minutes.
  All database rows, users, grounds, bookings, API keys, and URLs remain identical.
#>
param(
  [string]$Profile = "criceco",
  [string]$Region = "us-east-1",
  [string]$SnapshotId = "",
  [string]$AllowedCidr = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DbId = "criceco-grounds-dev"
$SnapPrefix = "criceco-grounds-dev-snap-"
$ApiHealthUrl = "https://d10ucv6zqh2nlj.cloudfront.net/api/v1/health"

Write-Host "=== CricEco Grounds: Restore Live AWS Runtime ===" -ForegroundColor Cyan

# Check if already live
$existingDb = ""
try {
  $existingDb = (aws rds describe-db-instances `
    --db-instance-identifier $DbId `
    --region $Region `
    --profile $Profile `
    --query "DBInstances[0].DBInstanceStatus" `
    --output text 2>$null).Trim()
} catch {
  $existingDb = ""
}

$existingSvc = ""
try {
  $existingSvc = (aws ecs describe-services `
    --cluster criceco-grounds-dev-cluster `
    --services criceco-grounds-dev-api `
    --region $Region `
    --profile $Profile `
    --query "services[0].status" `
    --output text 2>$null).Trim()
} catch {
  $existingSvc = ""
}

if (-not $Force -and $existingDb -eq "available" -and $existingSvc -eq "ACTIVE") {
  Write-Host "Environment is already running (RDS=$existingDb, ECS=$existingSvc). Use -Force to redeploy." -ForegroundColor Green
  Write-Host "API Health: $ApiHealthUrl"
  Write-Host "Web App:    https://main.d29bsuv4zq3mrq.amplifyapp.com"
  exit 0
}

# 1. Resolve latest available manual snapshot if RDS does not currently exist
$cdkContextArgs = @("-c", "runtimeEnabled=true")
if (-not $existingDb -or $existingDb -eq "None") {
  if (-not $SnapshotId) {
    Write-Host "[1/5] Finding latest manual RDS snapshot ($SnapPrefix*)..." -ForegroundColor Yellow
    $snapsJson = aws rds describe-db-snapshots `
      --snapshot-type manual `
      --region $Region `
      --profile $Profile `
      --query "DBSnapshots[?starts_with(DBSnapshotIdentifier, '$SnapPrefix') && Status=='available'].{Id:DBSnapshotIdentifier,Time:SnapshotCreateTime}" `
      --output json
    if ($LASTEXITCODE -ne 0) { throw "Failed listing RDS snapshots." }
    $snaps = @($snapsJson | ConvertFrom-Json | Sort-Object Time -Descending)
    if ($snaps.Count -eq 0) {
      throw "No available manual snapshot found with prefix '$SnapPrefix'. Pass -SnapshotId explicitly or deploy without snapshot."
    }
    $SnapshotId = $snaps[0].Id
  }
  Write-Host "      Restoring from snapshot: $SnapshotId" -ForegroundColor Green
  $cdkContextArgs += @("-c", "restoreSnapshotId=$SnapshotId")
} else {
  Write-Host "[1/5] RDS instance '$DbId' already exists (status=$existingDb) - reusing existing DB." -ForegroundColor DarkGray
}

# 2. Detect developer public IPv4 for RDS /32 SG rule if not supplied
if (-not $AllowedCidr) {
  try {
    $myIp = (Invoke-RestMethod -Uri "https://checkip.amazonaws.com" -TimeoutSec 10).Trim()
    if ($myIp -match '^\d{1,3}(\.\d{1,3}){3}$') {
      $AllowedCidr = "$myIp/32"
      Write-Host "[2/5] Detected workstation IPv4: $AllowedCidr" -ForegroundColor Yellow
    }
  } catch {
    Write-Host "[2/5] Could not auto-detect public IP; falling back to default CDK CIDR." -ForegroundColor DarkGray
  }
}
if ($AllowedCidr) {
  $cdkContextArgs += @("-c", "devAllowedCidr=$AllowedCidr")
}

# 3. Compile CDK TypeScript project
Write-Host "[3/5] Building @criceco/infra..." -ForegroundColor Yellow
Push-Location $RepoRoot
try {
  npm run build --workspace=@criceco/infra
  if ($LASTEXITCODE -ne 0) { throw "Failed building @criceco/infra." }

  Push-Location (Join-Path $RepoRoot "infra/cdk")
  try {
    # 4. Deploy CricEcoDatabaseDevStack FIRST with --exclusively (restores RDS from snapshot)
    Write-Host "[4/5] Restoring RDS PostgreSQL 17 (CricEcoDatabaseDevStack - ~5-7 minutes)..." -ForegroundColor Yellow
    & npx cdk deploy CricEcoDatabaseDevStack --exclusively @cdkContextArgs --require-approval never --profile $Profile
    if ($LASTEXITCODE -ne 0) { throw "Failed deploying CricEcoDatabaseDevStack." }

    # 5. Deploy CricEcoApiDevStack SECOND with --exclusively (provisions ALB, ECS Fargate 256/512, EventBridge worker, and live CloudFront routing)
    Write-Host "[5/5] Starting API runtime (CricEcoApiDevStack - ~3-4 minutes)..." -ForegroundColor Yellow
    & npx cdk deploy CricEcoApiDevStack --exclusively @cdkContextArgs --require-approval never --profile $Profile
    if ($LASTEXITCODE -ne 0) { throw "Failed deploying CricEcoApiDevStack." }
  } finally {
    Pop-Location
  }
} finally {
  Pop-Location
}

# Poll live API health endpoint until CloudFront & ECS are serving traffic
Write-Host ""
Write-Host "Waiting for live API health check ($ApiHealthUrl)..." -ForegroundColor Yellow
$healthy = $false
for ($i = 1; $i -le 30; $i++) {
  try {
    $res = Invoke-RestMethod -Uri $ApiHealthUrl -TimeoutSec 10
    if ($res.status -eq "ok" -and $res.database -eq "connected") {
      $healthy = $true
      break
    }
  } catch {
    # CloudFront propagation or ALB warm-up still in progress
  }
  Start-Sleep -Seconds 10
}

Write-Host ""
if ($healthy) {
  Write-Host "=== CricEco Grounds Is LIVE and Healthy ===" -ForegroundColor Green
} else {
  Write-Host "=== Stacks Deployed (CloudFront edge propagation may still take 1-2 min) ===" -ForegroundColor Yellow
}
Write-Host "Web App (Amplify): https://main.d29bsuv4zq3mrq.amplifyapp.com"
Write-Host "API Health:        $ApiHealthUrl"
Write-Host "Swagger API Docs:  https://d10ucv6zqh2nlj.cloudfront.net/api/docs"
Write-Host "Remember to run 'npm run aws:stop' when finished to drop idle cost back to ~`$0.76/mo." -ForegroundColor Cyan
