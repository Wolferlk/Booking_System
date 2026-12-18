# Registers the Windows scheduled task "Daily Filing (Sasindu)": 17:45, Monday to Saturday.
# Runs only while this user is signed in (Claude's login lives in this profile).
# If the laptop was off or asleep at 17:45, it runs as soon as it is back.
# Remove it with:  Unregister-ScheduledTask -TaskName "Daily Filing (Sasindu)" -Confirm:$false
$node   = (Get-Command node).Source
$script = Join-Path $PSScriptRoot "daily-filing.mjs"

$action   = New-ScheduledTaskAction -Execute $node -Argument "`"$script`"" -WorkingDirectory $PSScriptRoot
$trigger  = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday,Saturday -At 17:45
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName "Daily Filing (Sasindu)" -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "Writes DAILY_TASK_LIST + uploadtext.md from git history and files the day in Online Work (Connect API)." -Force | Out-Null
Get-ScheduledTask -TaskName "Daily Filing (Sasindu)" | Get-ScheduledTaskInfo | Select-Object TaskName, NextRunTime
