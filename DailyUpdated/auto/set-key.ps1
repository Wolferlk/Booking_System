# Saves the Online Work Connect API key for the daily filing, encrypted with
# Windows DPAPI so only this Windows user on this laptop can read it.
# Run it yourself once:  powershell -ExecutionPolicy Bypass -File set-key.ps1
$dir = Join-Path $env:USERPROFILE ".daily-filing"
New-Item -ItemType Directory -Force $dir | Out-Null
$key = Read-Host -AsSecureString "Paste the Online Work Connect API key"
$key | ConvertFrom-SecureString | Set-Content -Encoding ascii (Join-Path $dir "connect-key.dpapi")
Write-Host "Saved to $dir\connect-key.dpapi (encrypted for $env:USERNAME)."
