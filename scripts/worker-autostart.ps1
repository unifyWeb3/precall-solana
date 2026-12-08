# Registers a Windows scheduled task, "Precall worker", that runs at this user's logon and starts the
# Precall worker inside WSL (tmux session `precall-worker`, via scripts/worker-start.sh). Idempotent:
# re-running replaces the task; worker-start.sh does nothing if the session is already running.
# Run from WSL:  powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w scripts/worker-autostart.ps1)"
# Remove:        Unregister-ScheduledTask -TaskName "Precall worker" -Confirm:$false
param(
  [string]$Distro = "Ubuntu",
  [string]$LinuxUser = "unify",
  [string]$Script = "/home/unify/precall/precall-solana/scripts/worker-start.sh"
)
$ErrorActionPreference = "Stop"
$name = "Precall worker"
$wslArgs = "-d $Distro -u $LinuxUser -- bash -lc '$Script'"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -Command `"wsl.exe $wslArgs`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "Starts the Precall worker (WSL tmux precall-worker) at logon" -Force | Out-Null
$t = Get-ScheduledTask -TaskName $name
"registered: $($t.TaskName) state=$($t.State) trigger=$($t.Triggers[0].CimClass.CimClassName) exec=$($t.Actions[0].Execute)"
