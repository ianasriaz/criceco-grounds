# Resumes paused AWS dev compute resources (RDS + App Runner if deployed).
param(
  [string]$Region = "us-east-1",
  [string]$Profile = "criceco"
)

$ErrorActionPreference = "Continue"

Write-Host "Starting RDS PostgreSQL 17 instance criceco-grounds-dev..."
aws rds start-db-instance --db-instance-identifier criceco-grounds-dev --region $Region --profile $Profile | Out-Null

$svcArn = aws apprunner list-services --region $Region --profile $Profile --query "ServiceSummaryList[?ServiceName=='criceco-grounds-dev-api'].ServiceArn | [0]" --output text 2>$null
if ($svcArn -and $svcArn -ne "None") {
  Write-Host "Resuming App Runner service criceco-grounds-dev-api..."
  aws apprunner resume-service --service-arn $svcArn --region $Region --profile $Profile | Out-Null
}

Write-Host "Resume requested. RDS typically becomes available within 2-4 minutes."
