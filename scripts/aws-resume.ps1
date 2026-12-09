# Resumes paused AWS dev compute resources (RDS start + ECS Fargate tasks -> 1).
param(
  [string]$Region = "us-east-1",
  [string]$Profile = "criceco"
)

$ErrorActionPreference = "Continue"

Write-Host "Starting RDS PostgreSQL 17 instance criceco-grounds-dev..."
aws rds start-db-instance --db-instance-identifier criceco-grounds-dev --region $Region --profile $Profile 2>$null | Out-Null

Write-Host "Scaling ECS Fargate service criceco-grounds-dev-api to 1 task..."
aws ecs update-service --cluster criceco-grounds-dev-cluster --service criceco-grounds-dev-api --desired-count 1 --region $Region --profile $Profile 2>$null | Out-Null

Write-Host "Resume requested. RDS and ECS typically become healthy within 2-4 minutes."
