# Pauses paid AWS dev compute resources (RDS + App Runner if deployed) to save credits when not coding.
param(
  [string]$Region = "us-east-1",
  [string]$Profile = "criceco"
)

$ErrorActionPreference = "Continue"

Write-Host "Stopping RDS PostgreSQL 17 instance criceco-grounds-dev..."
aws rds stop-db-instance --db-instance-identifier criceco-grounds-dev --region $Region --profile $Profile | Out-Null

$svcArn = aws apprunner list-services --region $Region --profile $Profile --query "ServiceSummaryList[?ServiceName=='criceco-grounds-dev-api'].ServiceArn | [0]" --output text 2>$null
if ($svcArn -and $svcArn -ne "None") {
  Write-Host "Pausing App Runner service criceco-grounds-dev-api..."
  aws apprunner pause-service --service-arn $svcArn --region $Region --profile $Profile | Out-Null
}

Write-Host "Pause requested. Note: AWS auto-restarts stopped RDS instances after 7 days."
