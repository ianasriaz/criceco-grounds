# Pauses paid AWS dev compute resources (ECS Fargate tasks -> 0 + RDS stop) to save credits.
param(
  [string]$Region = "us-east-1",
  [string]$Profile = "criceco"
)

$ErrorActionPreference = "Continue"

Write-Host "Scaling ECS Fargate service criceco-grounds-dev-api to 0 tasks..."
aws ecs update-service --cluster criceco-grounds-dev-cluster --service criceco-grounds-dev-api --desired-count 0 --region $Region --profile $Profile 2>$null | Out-Null

Write-Host "Stopping RDS PostgreSQL 17 instance criceco-grounds-dev..."
aws rds stop-db-instance --db-instance-identifier criceco-grounds-dev --region $Region --profile $Profile 2>$null | Out-Null

Write-Host "Pause requested. Note: AWS auto-restarts stopped RDS instances after 7 days."
