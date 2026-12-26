<#
.SYNOPSIS
  Stops all paid CricEco Grounds AWS runtime resources (RDS, ALB, ECS Fargate, Public IPv4s, EventBridge worker)
  while preserving all data via a rolling RDS snapshot and keeping CloudFront URLs, Cognito, S3, ECR, VPC, and Amplify intact.
  Drops idle AWS spend from ~$68.62/month to ~$0.76/month and prevents RDS 7-day auto-restart.
#>
param(
  [string]$Profile = "criceco",
  [string]$Region = "us-east-1",
  [int]$KeepSnapshots = 1,
  [switch]$SkipSnapshot
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DbId = "criceco-grounds-dev"
$SnapPrefix = "criceco-grounds-dev-snap-"
$MediaBucket = "criceco-grounds-dev-media-855735869000"

Write-Host "=== CricEco Grounds: Zero-Idle AWS Stop ===" -ForegroundColor Cyan

# 1. Check if RDS instance currently exists and create a fresh manual snapshot before removing it
$dbStatus = ""
try {
  $dbStatus = (aws rds describe-db-instances `
    --db-instance-identifier $DbId `
    --region $Region `
    --profile $Profile `
    --query "DBInstances[0].DBInstanceStatus" `
    --output text 2>$null).Trim()
} catch {
  $dbStatus = ""
}

if ($SkipSnapshot) {
  Write-Host "[1/5] -SkipSnapshot specified - keeping existing manual RDS snapshot." -ForegroundColor DarkGray
} elseif ($dbStatus -and $dbStatus -ne "None") {
  if ($dbStatus -eq "stopped") {
    throw "RDS instance '$DbId' is currently in 'stopped' state and cannot be snapshotted. Start it first (aws rds start-db-instance) or wait until 'available', then re-run npm run aws:stop."
  }
  if ($dbStatus -ne "available") {
    Write-Host "Waiting for RDS instance '$DbId' (currently '$dbStatus') to become available..." -ForegroundColor Yellow
    aws rds wait db-instance-available --db-instance-identifier $DbId --region $Region --profile $Profile
    if ($LASTEXITCODE -ne 0) { throw "Failed waiting for RDS instance to become available." }
  }

  $timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
  $snapId = "$SnapPrefix$timestamp"
  Write-Host "[1/5] Creating manual RDS snapshot '$snapId'..." -ForegroundColor Yellow
  aws rds create-db-snapshot `
    --db-instance-identifier $DbId `
    --db-snapshot-identifier $snapId `
    --region $Region `
    --profile $Profile `
    --output json | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to create RDS snapshot '$snapId'." }

  Write-Host "      Waiting for snapshot '$snapId' to finish (typically 1-3 minutes)..."
  aws rds wait db-snapshot-available `
    --db-snapshot-identifier $snapId `
    --region $Region `
    --profile $Profile
  if ($LASTEXITCODE -ne 0) { throw "RDS snapshot '$snapId' did not become available." }
  Write-Host "      Snapshot '$snapId' is available." -ForegroundColor Green

  # Prune older manual snapshots beyond $KeepSnapshots to keep snapshot storage minimal
  $allSnapsJson = aws rds describe-db-snapshots `
    --db-instance-identifier $DbId `
    --snapshot-type manual `
    --region $Region `
    --profile $Profile `
    --query "DBSnapshots[?starts_with(DBSnapshotIdentifier, '$SnapPrefix') && Status=='available'].{Id:DBSnapshotIdentifier,Time:SnapshotCreateTime}" `
    --output json
  if ($LASTEXITCODE -eq 0 -and $allSnapsJson) {
    $allSnaps = @($allSnapsJson | ConvertFrom-Json | Sort-Object Time -Descending)
    if ($allSnaps.Count -gt $KeepSnapshots) {
      $toDelete = $allSnaps | Select-Object -Skip $KeepSnapshots
      foreach ($old in $toDelete) {
        Write-Host "      Pruning older snapshot '$($old.Id)'..."
        aws rds delete-db-snapshot --db-snapshot-identifier $old.Id --region $Region --profile $Profile --output json | Out-Null
      }
    }
  }
} else {
  Write-Host "[1/5] RDS instance '$DbId' is not running - skipping snapshot creation." -ForegroundColor DarkGray
}

# 2. Upload lightweight paused status JSON to S3 media bucket so CloudFront returns clean HTTP 503 JSON
Write-Host "[2/5] Updating S3 paused maintenance marker..." -ForegroundColor Yellow
$tmpPaused = Join-Path $env:TEMP "criceco-paused.json"
$pausedPayload = '{"status":"paused","service":"criceco-grounds-api","message":"CricEco Grounds backend is currently paused to minimize AWS billing. Run npm run aws:start to restore all services and data."}'
[System.IO.File]::WriteAllText($tmpPaused, $pausedPayload, [System.Text.UTF8Encoding]::new($false))
aws s3 cp $tmpPaused "s3://$MediaBucket/system/paused.json" `
  --content-type "application/json" `
  --cache-control "no-store" `
  --region $Region `
  --profile $Profile | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Failed uploading system/paused.json to S3." }
Remove-Item $tmpPaused -ErrorAction SilentlyContinue

# 3. Compile CDK TypeScript project
Write-Host "[3/5] Building @criceco/infra..." -ForegroundColor Yellow
Push-Location $RepoRoot
try {
  npm run build --workspace=@criceco/infra
  if ($LASTEXITCODE -ne 0) { throw "Failed building @criceco/infra." }

  # 4. Deploy CricEcoApiDevStack FIRST with --exclusively (drops cross-stack imports before DB/Core touch exports)
  Write-Host "[4/5] Stopping API runtime (CricEcoApiDevStack -c runtimeEnabled=false)..." -ForegroundColor Yellow
  Push-Location (Join-Path $RepoRoot "infra/cdk")
  try {
    npx cdk deploy CricEcoApiDevStack `
      --exclusively `
      -c runtimeEnabled=false `
      --require-approval never `
      --profile $Profile
    if ($LASTEXITCODE -ne 0) { throw "Failed deploying CricEcoApiDevStack in stopped mode." }

    # 5. Deploy CricEcoDatabaseDevStack SECOND with --exclusively (deletes RDS while RETAINING VPC, SG, and DB Secret)
    Write-Host "[5/5] Stopping RDS database (CricEcoDatabaseDevStack -c runtimeEnabled=false)..." -ForegroundColor Yellow
    npx cdk deploy CricEcoDatabaseDevStack `
      --exclusively `
      -c runtimeEnabled=false `
      --require-approval never `
      --profile $Profile
    if ($LASTEXITCODE -ne 0) { throw "Failed deploying CricEcoDatabaseDevStack in stopped mode." }
  } finally {
    Pop-Location
  }
} finally {
  Pop-Location
}

Write-Host ""
Write-Host "=== CricEco Grounds Stopped Successfully ===" -ForegroundColor Green
Write-Host "Paid runtime deleted: RDS PostgreSQL 17, ALB, ECS Fargate, Public IPv4 ENIs, EventBridge 1-min worker."
Write-Host "Always-Free core preserved: CloudFront HTTPS URLs, Cognito, S3 buckets, ECR image, VPC, Amplify web app, DB Secret, and latest RDS snapshot."
Write-Host "Run 'npm run aws:start' anytime to restore the full system (~8-10 minutes)." -ForegroundColor Cyan
