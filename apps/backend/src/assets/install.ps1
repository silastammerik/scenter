# sCenter Windows agent installer.
#
# Run from an ELEVATED PowerShell (Windows PowerShell 5.1 or PowerShell 7):
#
#   With a token (command shown in the panel, already logged in):
#     [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
#     irm "https://your-scenter.example/agent/install.ps1?token=sct_agent_..." | iex
#
#   Without a token (device-code flow: you confirm in the browser):
#     [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
#     irm https://your-scenter.example/agent/install.ps1 | iex
#
# What it does: installs agent.ps1 under "%ProgramFiles%\sCenter", stores the
# configuration under "%ProgramData%\sCenter" (token protected with DPAPI,
# ACL limited to SYSTEM and Administrators) and registers two Scheduled Tasks
# that run as SYSTEM.
#
# This file must stay pure ASCII and must not use "exit" at the top level:
# it runs inside the administrator's own session through "irm | iex".
#
# The two values below are replaced by the backend. They are single quoted
# and the backend only accepts [A-Za-z0-9_-] in the token and
# scheme://host[:port] in the base URL, so nothing here can be interpreted.

$ScInstallToken = '__SCENTER_TOKEN__'
$ScInstallBase = '__SCENTER_BASE__'

function Test-ScInstallBaseUrl {
    # https://host[:port], or http:// only for localhost / 127.0.0.1 (dev).
    param([string]$Url)
    if (-not $Url) { return $false }
    if ($Url -match '^https://[A-Za-z0-9.-]+(:\d{1,5})?$') { return $true }
    if ($Url -match '^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$') { return $true }
    return $false
}

function Test-ScInstallToken {
    param([string]$Token)
    return ("$Token" -cmatch '^sct_agent_[A-Za-z0-9_-]+$')
}

function Test-ScInstallPlaceholder {
    # True when the backend did not replace the placeholder (raw asset).
    # The literal is split so this very check is not replaced as well.
    param([string]$Value)
    return ("$Value" -like ('*__SCENTER_' + '*'))
}

function Test-ScInstallElevated {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object System.Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Initialize-ScInstallTls {
    $proto = [System.Net.SecurityProtocolType]::Tls12
    try {
        $proto = $proto -bor [System.Net.SecurityProtocolType]::Tls13
    } catch {
        $null = $_
    }
    try {
        [System.Net.ServicePointManager]::SecurityProtocol = $proto
    } catch {
        [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
    }
}

function Invoke-ScInstallHttp {
    # Returns @{ Status; Bytes; Text }. UTF-8 in and out, no redirects, and
    # only towards an allowed origin.
    param([string]$Method = 'GET', [string]$Url, [string]$JsonBody, [int]$TimeoutSec = 30)
    $uri = New-Object System.Uri($Url)
    if (-not (Test-ScInstallBaseUrl $uri.GetLeftPart([System.UriPartial]::Authority))) {
        throw 'refusing to call a URL that is not HTTPS'
    }
    $req = [System.Net.HttpWebRequest][System.Net.WebRequest]::Create($uri)
    $req.Method = $Method
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    $req.AllowAutoRedirect = $false
    $req.UserAgent = 'sCenter-Agent-Installer (Windows)'
    if ($PSBoundParameters.ContainsKey('JsonBody')) {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($JsonBody)
        $req.ContentType = 'application/json; charset=utf-8'
        $req.ContentLength = $bytes.Length
        $stream = $req.GetRequestStream()
        try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    }
    $resp = $null
    try {
        $resp = $req.GetResponse()
    } catch {
        $ex = $_.Exception
        while ($null -ne $ex -and -not ($ex -is [System.Net.WebException])) { $ex = $ex.InnerException }
        if ($null -ne $ex -and $null -ne $ex.Response) { $resp = $ex.Response } else { throw }
    }
    try {
        $mem = New-Object System.IO.MemoryStream
        $rs = $resp.GetResponseStream()
        try { $rs.CopyTo($mem) } finally { $rs.Dispose() }
        $data = $mem.ToArray()
        return @{
            Status = [int]$resp.StatusCode
            Bytes  = $data
            Text   = [System.Text.Encoding]::UTF8.GetString($data)
        }
    } finally {
        $resp.Close()
    }
}

function Get-ScInstallSha256Hex {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($Bytes)
    } finally {
        $sha.Dispose()
    }
    return (-join ($hash | ForEach-Object { $_.ToString('x2') }))
}

function Test-ScInstallSha256 {
    param([byte[]]$Bytes, [string]$Expected)
    $want = "$Expected".Trim().ToLowerInvariant()
    if ($want -notmatch '^[0-9a-f]{64}$') { return $false }
    if ($null -eq $Bytes -or $Bytes.Length -eq 0) { return $false }
    return ((Get-ScInstallSha256Hex $Bytes) -eq $want)
}

function Get-ScInstallOsCaption {
    try {
        return "$((Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop).Caption)".Trim()
    } catch {
        return 'Windows'
    }
}

function Get-ScInstallDeviceToken {
    # Device-code flow, same as install.sh: ask for a code, show the URL,
    # wait until somebody approves it in the browser. Returns the token.
    param([string]$Base, [int]$Attempts = 120, [int]$SleepSec = 5)
    Write-Host ''
    Write-Host '[sCenter] No token in the URL: asking for approval in the browser...'
    $body = ConvertTo-Json -Compress -InputObject @{
        hostname  = "$([System.Net.Dns]::GetHostName())"
        osRelease = (Get-ScInstallOsCaption)
    }
    $r = Invoke-ScInstallHttp -Method 'POST' -Url ($Base + '/api/agent/device-code') -JsonBody $body
    if ($r.Status -lt 200 -or $r.Status -ge 300) { throw "the server refused the device-code request (HTTP $($r.Status))" }
    $created = ConvertFrom-Json -InputObject $r.Text
    $code = "$($created.code)"
    $verifyUrl = "$($created.verificationUrl)"
    if ($code -notmatch '^[A-Za-z0-9-]{4,64}$' -or -not $verifyUrl) { throw 'unexpected answer from the server' }

    Write-Host ''
    Write-Host '  Open this URL in your browser to confirm:'
    Write-Host ''
    Write-Host "    $verifyUrl"
    Write-Host ''
    Write-Host "  Code: $code"
    Write-Host ''
    Write-Host '[sCenter] Waiting for approval... (expires in 10 minutes)'

    for ($i = 0; $i -lt $Attempts; $i++) {
        Start-Sleep -Seconds $SleepSec
        $poll = $null
        try {
            $poll = Invoke-ScInstallHttp -Url ($Base + '/api/agent/device-code/' + $code) -TimeoutSec 15
        } catch {
            continue
        }
        if (-not $poll.Text) { continue }
        $state = $null
        try { $state = ConvertFrom-Json -InputObject $poll.Text } catch { continue }
        switch ("$($state.status)") {
            'approved' {
                $token = "$($state.agentToken)"
                if (-not (Test-ScInstallToken $token)) { throw 'approved, but the server sent no valid token' }
                Write-Host '[sCenter] Approved. Continuing...'
                return $token
            }
            'expired' { throw 'the code expired: run the install command again' }
            'not_found' { throw 'the code was not found on the server' }
            default { }
        }
    }
    throw 'timed out waiting for approval (10 minutes)'
}

function Get-ScInstallAgentBytes {
    # Downloads agent.ps1 from the base URL and checks it against the
    # SHA-256 the backend publishes. Returns the verified bytes.
    param([string]$Base)
    $v = Invoke-ScInstallHttp -Url ($Base + '/agent/version/windows')
    if ($v.Status -ne 200) { throw "could not read the agent version (HTTP $($v.Status))" }
    $info = ConvertFrom-Json -InputObject $v.Text
    $expected = "$($info.sha256)"
    $a = Invoke-ScInstallHttp -Url ($Base + '/agent/agent.ps1') -TimeoutSec 60
    if ($a.Status -ne 200) { throw "could not download the agent (HTTP $($a.Status))" }
    if (-not (Test-ScInstallSha256 -Bytes $a.Bytes -Expected $expected)) {
        throw 'the downloaded agent does not match the published SHA-256: aborting'
    }
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseInput($a.Text, [ref]$tokens, [ref]$errors)
    if ($null -ne $errors -and $errors.Count -gt 0) { throw 'the downloaded agent has syntax errors: aborting' }
    return , $a.Bytes
}

function Get-ScInstallShell {
    # Windows PowerShell ships with every supported Windows version, so the
    # tasks do not depend on an optional PowerShell 7 install.
    $ps = Join-Path "$env:SystemRoot" 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if (Test-Path -LiteralPath $ps) { return $ps }
    return (Get-Process -Id $PID).Path
}

function Get-ScInstallTaskArguments {
    # The command line of the tasks. It carries the mode only, never the token.
    param([string]$AgentPath, [string]$Mode)
    return ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" {1}' -f $AgentPath, $Mode)
}

function Set-ScInstallDirAcl {
    # SYSTEM and Administrators only, inheritance removed: nobody else can
    # replace a script that runs as SYSTEM.
    param([string]$Path)
    $acl = Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRule($rule) }
    $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
    foreach ($sidText in @('S-1-5-18', 'S-1-5-32-544')) {
        $sid = New-Object System.Security.Principal.SecurityIdentifier($sidText)
        $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
            $sid,
            [System.Security.AccessControl.FileSystemRights]::FullControl,
            $inherit,
            [System.Security.AccessControl.PropagationFlags]::None,
            [System.Security.AccessControl.AccessControlType]::Allow)
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Invoke-ScInstallConfigure {
    # Hands the base URL and the token to "agent.ps1 configure" through
    # standard input. The token is never an argument (process listings)
    # and never an environment variable.
    param([string]$Shell, [string]$AgentPath, [string]$Base, [string]$Token)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Shell
    $psi.Arguments = (Get-ScInstallTaskArguments -AgentPath $AgentPath -Mode 'configure')
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    try {
        $proc.StandardInput.WriteLine($Base)
        $proc.StandardInput.WriteLine($Token)
        $proc.StandardInput.Close()
        $out = $proc.StandardOutput.ReadToEnd()
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) {
            throw ("could not store the configuration: {0}" -f "$out".Trim())
        }
    } finally {
        $proc.Dispose()
    }
}

function Register-ScInstallTasks {
    param([string]$Shell, [string]$AgentPath)
    $taskPath = '\sCenter\'
    $tickName = 'sCenter Agent Tick'
    $workerName = 'sCenter Agent Worker'
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

    # Tick: every minute. A long RepetitionDuration instead of "indefinitely"
    # because Windows Server 2012 R2 / 2016 reject TimeSpan.MaxValue.
    $tickAction = New-ScheduledTaskAction -Execute $Shell -Argument (Get-ScInstallTaskArguments -AgentPath $AgentPath -Mode 'tick')
    $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
        -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
    $boot = New-ScheduledTaskTrigger -AtStartup
    $tickSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
    [void](Register-ScheduledTask -TaskPath $taskPath -TaskName $tickName -Action $tickAction `
            -Trigger @($repeat, $boot) -Principal $principal -Settings $tickSettings -Force `
            -Description 'sCenter agent: sends one heartbeat every minute.')

    # Worker: long-poll loop. Starts at boot and is restarted when it dies.
    # The tick also starts it again when it finds it stopped.
    $workerAction = New-ScheduledTaskAction -Execute $Shell -Argument (Get-ScInstallTaskArguments -AgentPath $AgentPath -Mode 'worker')
    $workerSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([System.TimeSpan]::Zero) `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
    [void](Register-ScheduledTask -TaskPath $taskPath -TaskName $workerName -Action $workerAction `
            -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $workerSettings -Force `
            -Description 'sCenter agent: runs the tasks queued in the panel.')

    Start-ScheduledTask -TaskPath $taskPath -TaskName $workerName
    Start-ScheduledTask -TaskPath $taskPath -TaskName $tickName
}

function Unregister-ScInstallTasks {
    foreach ($name in @('sCenter Agent Worker', 'sCenter Agent Tick')) {
        try { Stop-ScheduledTask -TaskPath '\sCenter\' -TaskName $name -ErrorAction Stop } catch { $null = $_ }
        try {
            Unregister-ScheduledTask -TaskPath '\sCenter\' -TaskName $name -Confirm:$false -ErrorAction Stop
        } catch {
            $null = $_
        }
    }
}

function Clear-ScInstallHistory {
    # The install command carries the token in its URL. Take that line out
    # of the PSReadLine history so it does not stay on disk. Best effort.
    try {
        $opt = Get-PSReadLineOption -ErrorAction Stop
        $file = "$($opt.HistorySavePath)"
        if ($file -and (Test-Path -LiteralPath $file)) {
            $lines = @(Get-Content -LiteralPath $file -ErrorAction Stop)
            $kept = @($lines | Where-Object { $_ -notmatch 'sct_agent_[A-Za-z0-9_-]+' })
            if ($kept.Count -ne $lines.Count) {
                Set-Content -LiteralPath $file -Value $kept -Encoding UTF8 -ErrorAction Stop
            }
        }
    } catch {
        $null = $_
    }
}

function Invoke-ScInstall {
    param([string]$Token, [string]$Base)

    if ($env:OS -ne 'Windows_NT') { throw 'this installer is for Windows' }
    $psv = $PSVersionTable.PSVersion
    if ($psv.Major -lt 5 -or ($psv.Major -eq 5 -and $psv.Minor -lt 1)) {
        throw 'PowerShell 5.1 or newer is required'
    }
    if (-not (Test-ScInstallElevated)) {
        throw 'run this from an elevated PowerShell (Run as administrator)'
    }
    if ((Test-ScInstallPlaceholder $Token) -or (Test-ScInstallPlaceholder $Base)) {
        throw 'the script was downloaded the wrong way (placeholder not replaced)'
    }
    if (-not (Test-ScInstallBaseUrl $Base)) {
        throw "invalid server URL: $Base (HTTPS is required)"
    }
    if ($Token -and -not (Test-ScInstallToken $Token)) {
        throw 'the token in the URL is malformed'
    }

    Initialize-ScInstallTls

    if (-not $Token) {
        $Token = Get-ScInstallDeviceToken -Base $Base
    }

    $programFiles = $env:ProgramFiles
    if (-not $programFiles) { throw 'ProgramFiles is not defined' }
    $installDir = Join-Path $programFiles 'sCenter'
    $agentPath = Join-Path $installDir 'agent.ps1'
    $shell = Get-ScInstallShell

    Write-Host "[sCenter] Installing in $installDir"
    $agentBytes = Get-ScInstallAgentBytes -Base $Base

    # A previous install keeps running the old file until its tasks stop.
    Unregister-ScInstallTasks

    if (-not (Test-Path -LiteralPath $installDir)) {
        [void](New-Item -ItemType Directory -Path $installDir -Force)
    }
    Set-ScInstallDirAcl -Path $installDir
    [System.IO.File]::WriteAllBytes($agentPath, $agentBytes)

    Invoke-ScInstallConfigure -Shell $shell -AgentPath $agentPath -Base $Base -Token $Token
    Register-ScInstallTasks -Shell $shell -AgentPath $agentPath
    Clear-ScInstallHistory

    Write-Host ''
    Write-Host '[sCenter] Installed. The first heartbeat is sent within a minute.'
    Write-Host '          Tasks: Task Scheduler > sCenter (Agent Tick, Agent Worker)'
    Write-Host '          Log:   %ProgramData%\sCenter\logs\agent.log'
    Write-Host "          To remove: irm $Base/agent/uninstall.ps1 | iex"
}

# SCENTER_INSTALL_LIB=1 loads the functions only (used by the tests).
if ($env:SCENTER_INSTALL_LIB -ne '1') {
    $ScInstallFailed = $false
    try {
        Invoke-ScInstall -Token $ScInstallToken -Base $ScInstallBase
    } catch {
        $ScInstallFailed = $true
        Write-Host ("[sCenter] Install failed: {0}" -f $_.Exception.Message) -ForegroundColor Red
    }
    $ScInstallToken = $null
    # Only when run as a file: "exit" inside "irm | iex" would close the
    # administrator's console.
    if ($ScInstallFailed -and $PSCommandPath) { exit 1 }
}
