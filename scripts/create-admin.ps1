# Creates a real CricEco Admin user in Amazon Cognito and assigns them to the 'admin' group.
param(
  [Parameter(Mandatory = $true)][string]$Email,
  [Parameter(Mandatory = $true)][string]$FullName,
  [string]$UserPoolId = "us-east-1_4m7TXZeiQ",
  [string]$Region = "us-east-1",
  [string]$Profile = "criceco"
)

$ErrorActionPreference = "Stop"
$secPwd = Read-Host "Enter initial temporary password (min 10 chars, upper, lower, digit, symbol)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPwd)
$plainPwd = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

aws cognito-idp admin-create-user `
  --user-pool-id $UserPoolId `
  --username $Email.Trim().ToLower() `
  --temporary-password $plainPwd `
  --message-action SUPPRESS `
  --user-attributes "Name=email,Value=$($Email.Trim().ToLower())" "Name=email_verified,Value=true" "Name=name,Value=$FullName" `
  --region $Region `
  --profile $Profile | Out-Null

aws cognito-idp admin-add-user-to-group `
  --user-pool-id $UserPoolId `
  --username $Email.Trim().ToLower() `
  --group-name admin `
  --region $Region `
  --profile $Profile | Out-Null

Write-Host "Admin account '$Email' created in Cognito group 'admin'. Sign in at http://localhost:3000/login to set your permanent password."
