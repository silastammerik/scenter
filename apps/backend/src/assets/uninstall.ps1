# Uninstall the sCenter Windows agent.
#
# Run from an ELEVATED PowerShell:
#   irm https://your-scenter.example/agent/uninstall.ps1 | iex
#
# Removes the two Scheduled Tasks, the program files and the configuration
# (token included). Pure ASCII, no "exit" at the top level (it runs inside
# the administrator's own session).

function Test-ScUninstallElevated {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object System.Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-ScUninstallTargets {
    # Only directories literally named "sCenter" directly under ProgramFiles
    # and ProgramData are ever removed.
    param([string]$ProgramFiles, [string]$ProgramData)
    $targets = @()
    foreach ($root in @($ProgramData, $ProgramFiles)) {
        if (-not $root) { continue }
        if ($root.Trim().Length -lt 4) { continue }
        $targets += [System.IO.Path]::Combine($root, 'sCenter')
    }
    return , $targets
}

function Invoke-ScUninstallAgent {
    if ($env:OS -ne 'Windows_NT') { throw 'this script is for Windows' }
    if (-not (Test-ScUninstallElevated)) {
        throw 'run this from an elevated PowerShell (Run as administrator)'
    }

    Write-Host '[sCenter] Removing the agent'
    foreach ($name in @('sCenter Agent Worker', 'sCenter Agent Tick')) {
        try { Stop-ScheduledTask -TaskPath '\sCenter\' -TaskName $name -ErrorAction Stop } catch { $null = $_ }
        try {
            Unregister-ScheduledTask -TaskPath '\sCenter\' -TaskName $name -Confirm:$false -ErrorAction Stop
        } catch {
            $null = $_
        }
    }
    # The (now empty) task folder.
    try {
        $service = New-Object -ComObject 'Schedule.Service'
        $service.Connect()
        $service.GetFolder('\').DeleteFolder('sCenter', 0)
    } catch {
        $null = $_
    }

    # Give a running tick or worker a moment to release its files.
    Start-Sleep -Seconds 2
    foreach ($dir in (Get-ScUninstallTargets -ProgramFiles $env:ProgramFiles -ProgramData $env:ProgramData)) {
        if (Test-Path -LiteralPath $dir) {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path -LiteralPath $dir) {
                Write-Host "[sCenter] Could not remove $dir completely (a file is in use). Remove it by hand."
            }
        }
    }
    Write-Host '[sCenter] Removed.'
}

# SCENTER_INSTALL_LIB=1 loads the functions only (used by the tests).
if ($env:SCENTER_INSTALL_LIB -ne '1') {
    $ScUninstallFailed = $false
    try {
        Invoke-ScUninstallAgent
    } catch {
        $ScUninstallFailed = $true
        Write-Host ("[sCenter] Uninstall failed: {0}" -f $_.Exception.Message) -ForegroundColor Red
    }
    if ($ScUninstallFailed -and $PSCommandPath) { exit 1 }
}
