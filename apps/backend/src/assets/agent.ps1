# sCenter Windows agent.
#
# Speaks the same protocol as the Linux agent (agent.sh):
#   tick      one heartbeat (Scheduled Task, every minute, SYSTEM)
#   worker    long-poll loop that runs queued tools (Scheduled Task, at startup)
#   update    force a self-update check now
#   uninstall remove tasks, config and files
#   configure store base URL + token read from standard input (installer)
#   lib       load the functions only (used by the tests)
#
# Compatible with Windows PowerShell 5.1 and PowerShell 7. No third-party
# modules. This file must stay pure ASCII: Windows PowerShell 5.1 reads a
# BOM-less script as ANSI.
#
# Security rules this script follows:
#   - TLS 1.2 or newer, HTTPS only (plain http only for localhost, in dev).
#   - The token lives in a DPAPI (machine scope) protected file whose ACL
#     allows only SYSTEM and Administrators. It is never printed and never
#     placed on a command line.
#   - Self-update downloads only from the configured base URL and verifies
#     the SHA-256 that the backend publishes.
#   - Nothing received from the server is ever passed to Invoke-Expression.
param([string]$Mode = '')

$AgentVersion = "0.1.0"

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# --------------------------------------------------------------------------
# Paths and constants (script scope so the tests can point them elsewhere)
# --------------------------------------------------------------------------

$script:ScProgramFiles = $env:ProgramFiles
if (-not $script:ScProgramFiles) { $script:ScProgramFiles = 'C:\Program Files' }
$script:ScProgramData = $env:ProgramData
if (-not $script:ScProgramData) { $script:ScProgramData = 'C:\ProgramData' }

$script:ScInstallDir = [System.IO.Path]::Combine($script:ScProgramFiles, 'sCenter')
$script:ScDataDir = [System.IO.Path]::Combine($script:ScProgramData, 'sCenter')
$script:ScTaskPath = '\sCenter\'
$script:ScTickTaskName = 'sCenter Agent Tick'
$script:ScWorkerTaskName = 'sCenter Agent Worker'

$script:ScTokenPattern = '^sct_agent_[A-Za-z0-9_-]+$'
$script:ScSecurityCacheSec = 600        # security audit: every 10 minutes
$script:ScUpdatesSendSec = 3600         # pending updates report: hourly
$script:ScUpdatesRefreshSec = 86400     # Windows Update search: every 24 hours
$script:ScUpdatesScanTimeoutSec = 1200  # give up on a search after 20 minutes
$script:ScInventorySendSec = 21600      # hotfixes + software: every 6 hours
$script:ScStreamChunk = 16000
$script:ScStreamIntervalMs = 1500
$script:ScTopProcesses = 20
$script:ScScan = $null

# Windows Update category ids (the names are localized, the ids are not).
$script:ScWuSecurityCategory = '0fa1201d-4330-4fa8-8ae9-b877473b6441'
$script:ScWuCriticalCategory = 'e6cf1350-c01b-414d-a61f-263d14d133b4'

# Automatic services that are normally stopped on a healthy machine.
$script:ScServiceNoise = @(
    'sppsvc', 'gupdate', 'gupdatem', 'edgeupdate', 'edgeupdatem', 'RemoteRegistry',
    'MapsBroker', 'WbioSrvc', 'CDPSvc', 'ShellHWDetection', 'TrustedInstaller',
    'tiledatamodelsvc', 'BITS', 'DoSvc', 'wuauserv', 'UsoSvc', 'WaaSMedicSvc',
    'IaasVmProvider', 'GoogleUpdaterService', 'GoogleUpdaterInternalService',
    'MozillaMaintenance', 'stisvc', 'TabletInputService', 'dbupdate', 'dbupdatem'
)

# --------------------------------------------------------------------------
# Small pure helpers
# --------------------------------------------------------------------------

function Get-ScStatePath {
    param([string]$Name)
    return (Join-Path (Join-Path $script:ScDataDir 'state') $Name)
}

function ConvertTo-ScText {
    # Fresh, plain string, cut to $Max characters. Windows PowerShell 5.1
    # serializes strings that carry extended properties as objects, so every
    # string that goes into the heartbeat passes through here.
    param($Value, [int]$Max = 255)
    if ($null -eq $Value) { return '' }
    $s = "$Value"
    if ($s.Length -gt $Max) { $s = $s.Substring(0, $Max) }
    return $s
}

function ConvertTo-ScLong {
    param($Value, [long]$Default = 0)
    if ($null -eq $Value) { return $Default }
    try {
        $n = [double]"$Value"
        if ($n -lt 0) { return $Default }
        return [long][math]::Floor($n)
    } catch {
        return $Default
    }
}

function ConvertTo-ScIso {
    param($Date)
    if ($null -eq $Date) { return $null }
    return ([datetime]$Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture)
}

function ConvertTo-ScDate {
    # Accepts a DateTime, an ISO string or a DMTF string (20240131083000.000000+000).
    param($Value)
    if ($null -eq $Value) { return $null }
    if ($Value -is [datetime]) { return $Value }
    $s = "$Value"
    if (-not $s) { return $null }
    if ($s -match '^\d{14}\.\d{6}[+-]\d{3}$') {
        try { return [System.Management.ManagementDateTimeConverter]::ToDateTime($s) } catch { $null = $_ }
        try {
            return [datetime]::ParseExact($s.Substring(0, 14), 'yyyyMMddHHmmss', [System.Globalization.CultureInfo]::InvariantCulture)
        } catch { return $null }
    }
    $parsed = [datetime]::MinValue
    $styles = [System.Globalization.DateTimeStyles]::AssumeUniversal -bor [System.Globalization.DateTimeStyles]::AdjustToUniversal
    if ([datetime]::TryParse($s, [System.Globalization.CultureInfo]::InvariantCulture, $styles, [ref]$parsed)) {
        return $parsed
    }
    return $null
}

function ConvertTo-ScJson {
    param($InputObject)
    return (ConvertTo-Json -InputObject $InputObject -Depth 12 -Compress)
}

function Compare-ScVersion {
    # Numeric, segment by segment. Returns -1, 0 or 1. Non-numeric parts
    # of a segment are ignored ("5870-beta" counts as 5870).
    param([string]$A, [string]$B)
    $pa = @("$A".Split('.'))
    $pb = @("$B".Split('.'))
    $n = [math]::Max($pa.Count, $pb.Count)
    for ($i = 0; $i -lt $n; $i++) {
        $x = [long]0
        $y = [long]0
        if ($i -lt $pa.Count -and $pa[$i] -match '^\s*(\d+)') { $x = [long]$Matches[1] }
        if ($i -lt $pb.Count -and $pb[$i] -match '^\s*(\d+)') { $y = [long]$Matches[1] }
        if ($x -lt $y) { return -1 }
        if ($x -gt $y) { return 1 }
    }
    return 0
}

function Test-ScVersionString {
    param([string]$Version)
    return ("$Version" -match '^\d+(\.\d+){1,3}$')
}

function Test-ScUpdateNeeded {
    # Same rule as the Linux agent: the backend is the source of truth, so
    # any different (and well formed) version is installed, including a
    # rollback.
    param([string]$Current, [string]$Remote)
    if (-not (Test-ScVersionString $Remote)) { return $false }
    return ((Compare-ScVersion $Current $Remote) -ne 0)
}

function Test-ScBaseUrl {
    # https://host[:port], or http:// only for localhost / 127.0.0.1.
    param([string]$Url)
    if (-not $Url) { return $false }
    if ($Url -match '^https://[A-Za-z0-9.-]+(:\d{1,5})?$') { return $true }
    if ($Url -match '^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$') { return $true }
    return $false
}

function Get-ScSha256Hex {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($Bytes)
    } finally {
        $sha.Dispose()
    }
    return (-join ($hash | ForEach-Object { $_.ToString('x2') }))
}

function Test-ScSha256 {
    # True only when $Expected is a well formed SHA-256 and matches $Bytes.
    param([byte[]]$Bytes, [string]$Expected)
    if (-not $Expected) { return $false }
    $want = "$Expected".Trim().ToLowerInvariant()
    if ($want -notmatch '^[0-9a-f]{64}$') { return $false }
    if ($null -eq $Bytes -or $Bytes.Length -eq 0) { return $false }
    return ((Get-ScSha256Hex $Bytes) -eq $want)
}

function Get-ScVersionFromScript {
    param([string]$Text)
    $m = [regex]::Match("$Text", '(?m)^\$AgentVersion = "(\d+(?:\.\d+){1,3})"')
    if ($m.Success) { return $m.Groups[1].Value }
    return $null
}

function Test-ScScriptSyntax {
    param([string]$Text)
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseInput($Text, [ref]$tokens, [ref]$errors)
    return ($null -eq $errors -or $errors.Count -eq 0)
}

# --------------------------------------------------------------------------
# Logging and state files
# --------------------------------------------------------------------------

function Write-ScLog {
    param([string]$Message)
    try {
        $dir = Join-Path $script:ScDataDir 'logs'
        if (-not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir -Force) }
        $file = Join-Path $dir 'agent.log'
        if ((Test-Path -LiteralPath $file) -and ((Get-Item -LiteralPath $file).Length -gt 1048576)) {
            Move-Item -LiteralPath $file -Destination "$file.1" -Force
        }
        $line = '{0} [{1}] {2}' -f (ConvertTo-ScIso (Get-Date)), $PID, $Message
        [System.IO.File]::AppendAllText($file, $line + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        # Logging must never break the agent.
        $null = $_
    }
}

function Read-ScStateText {
    param([string]$Name)
    $file = Get-ScStatePath $Name
    if (-not (Test-Path -LiteralPath $file)) { return $null }
    try {
        return [System.IO.File]::ReadAllText($file).Trim()
    } catch {
        return $null
    }
}

function Write-ScStateText {
    param([string]$Name, [string]$Text)
    $dir = Join-Path $script:ScDataDir 'state'
    if (-not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir -Force) }
    $file = Join-Path $dir $Name
    $tmp = "$file.tmp"
    [System.IO.File]::WriteAllText($tmp, $Text, (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination $file -Force
}

function Remove-ScState {
    param([string]$Name)
    $file = Get-ScStatePath $Name
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
}

function Get-ScStateAgeSec {
    # Seconds since the unix timestamp stored in a state file; a huge number
    # when the file does not exist.
    param([string]$Name)
    $raw = Read-ScStateText $Name
    $then = [long]0
    if (-not $raw -or -not [long]::TryParse($raw, [ref]$then)) { return [long]::MaxValue }
    $now = [long]([datetime]::UtcNow - [datetime]'1970-01-01').TotalSeconds
    return [math]::Max([long]0, $now - $then)
}

function Set-ScStateNow {
    param([string]$Name)
    $now = [long]([datetime]::UtcNow - [datetime]'1970-01-01').TotalSeconds
    Write-ScStateText $Name "$now"
}

# --------------------------------------------------------------------------
# Config: base URL and DPAPI protected token
# --------------------------------------------------------------------------

function Invoke-ScDpapi {
    # Windows only. Machine scope: any process on this machine that can read
    # the file could decrypt it, which is why the ACL is the first barrier.
    # DPAPI keeps the token useless if the file leaves the machine (backup,
    # disk image, copy).
    param([byte[]]$Bytes, [switch]$Unprotect)
    try { Add-Type -AssemblyName System.Security -ErrorAction Stop } catch { $null = $_ }
    $entropy = [System.Text.Encoding]::UTF8.GetBytes('sCenter-agent-token-v1')
    $scope = [System.Security.Cryptography.DataProtectionScope]::LocalMachine
    if ($Unprotect) {
        return , ([System.Security.Cryptography.ProtectedData]::Unprotect($Bytes, $entropy, $scope))
    }
    return , ([System.Security.Cryptography.ProtectedData]::Protect($Bytes, $entropy, $scope))
}

function Protect-ScSecret {
    param([string]$Secret)
    [byte[]]$plain = [System.Text.Encoding]::UTF8.GetBytes($Secret)
    [byte[]]$enc = Invoke-ScDpapi -Bytes $plain
    return ('dpapi:' + [System.Convert]::ToBase64String($enc))
}

function Unprotect-ScSecret {
    param([string]$Stored)
    $text = "$Stored".Trim()
    if (-not $text.StartsWith('dpapi:')) {
        throw 'token file is not DPAPI protected'
    }
    [byte[]]$enc = [System.Convert]::FromBase64String($text.Substring(6))
    [byte[]]$plain = Invoke-ScDpapi -Bytes $enc -Unprotect
    return [System.Text.Encoding]::UTF8.GetString($plain)
}

function Set-ScRestrictedAcl {
    # Windows only. Replaces the ACL with: SYSTEM and Administrators, full
    # control, inheritance from the parent removed.
    param([string]$Path)
    $isDir = Test-Path -LiteralPath $Path -PathType Container
    $acl = Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRule($rule) }
    $inherit = [System.Security.AccessControl.InheritanceFlags]::None
    if ($isDir) {
        $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
    }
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

function Test-ScRestrictedAcl {
    # Windows only. True when the ACL is protected and names nobody besides
    # SYSTEM and Administrators.
    param([string]$Path)
    $acl = Get-Acl -LiteralPath $Path
    if (-not $acl.AreAccessRulesProtected) { return $false }
    $rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
    if ($rules.Count -eq 0) { return $false }
    foreach ($rule in $rules) {
        $sid = $rule.IdentityReference.Value
        if ($sid -ne 'S-1-5-18' -and $sid -ne 'S-1-5-32-544') { return $false }
    }
    return $true
}

function Save-ScConfig {
    # The data directory is locked down before the token is written, so the
    # file is never readable by other users, not even for an instant.
    param([string]$BaseUrl, [string]$Token)
    if (-not (Test-ScBaseUrl $BaseUrl)) { throw 'invalid base URL' }
    if ($Token -notmatch $script:ScTokenPattern) { throw 'invalid agent token format' }
    if (-not (Test-Path -LiteralPath $script:ScDataDir)) {
        [void](New-Item -ItemType Directory -Path $script:ScDataDir -Force)
    }
    Set-ScRestrictedAcl -Path $script:ScDataDir
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $tokenFile = Join-Path $script:ScDataDir 'agent.token'
    [System.IO.File]::WriteAllText($tokenFile, '', $utf8)
    Set-ScRestrictedAcl -Path $tokenFile
    [System.IO.File]::WriteAllText($tokenFile, (Protect-ScSecret $Token), $utf8)
    [System.IO.File]::WriteAllText((Join-Path $script:ScDataDir 'base'), $BaseUrl, $utf8)
}

function Read-ScConfig {
    $baseFile = Join-Path $script:ScDataDir 'base'
    $tokenFile = Join-Path $script:ScDataDir 'agent.token'
    if (-not (Test-Path -LiteralPath $baseFile) -or -not (Test-Path -LiteralPath $tokenFile)) {
        throw 'agent is not configured (run the installer)'
    }
    $base = [System.IO.File]::ReadAllText($baseFile).Trim()
    if (-not (Test-ScBaseUrl $base)) { throw 'configured base URL is not allowed (https only)' }
    $token = Unprotect-ScSecret ([System.IO.File]::ReadAllText($tokenFile))
    if ($token -notmatch $script:ScTokenPattern) { throw 'stored agent token is malformed' }
    return @{ Base = $base; Token = $token }
}

# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

function Initialize-ScTls {
    $proto = [System.Net.SecurityProtocolType]::Tls12
    try {
        $proto = $proto -bor [System.Net.SecurityProtocolType]::Tls13
    } catch {
        # TLS 1.3 is not defined on older .NET Framework versions.
        $null = $_
    }
    try {
        [System.Net.ServicePointManager]::SecurityProtocol = $proto
    } catch {
        [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
    }
}

function Invoke-ScHttp {
    # Returns @{ Status; Bytes; Text; Headers }. Bodies go out and come back
    # as UTF-8 bytes, so the result is the same on PowerShell 5.1 and 7.
    # Redirects are not followed: a request never leaves the configured host.
    param(
        [string]$Method = 'GET',
        [string]$Url,
        [string]$Token,
        [string]$JsonBody,
        [int]$TimeoutSec = 30
    )
    $uri = New-Object System.Uri($Url)
    $origin = $uri.GetLeftPart([System.UriPartial]::Authority)
    if (-not (Test-ScBaseUrl $origin)) { throw "refusing to call a URL that is not HTTPS: $origin" }

    $req = [System.Net.HttpWebRequest][System.Net.WebRequest]::Create($uri)
    $req.Method = $Method
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    $req.AllowAutoRedirect = $false
    $req.UserAgent = "sCenter-Agent/$AgentVersion (Windows)"
    $req.Accept = 'application/json, text/plain'
    if ($Token) { $req.Headers.Add('X-Scenter-Agent', $Token) }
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
        if ($null -ne $ex -and $null -ne $ex.Response) {
            $resp = $ex.Response
        } else {
            throw
        }
    }
    try {
        $mem = New-Object System.IO.MemoryStream
        $rs = $resp.GetResponseStream()
        try { $rs.CopyTo($mem) } finally { $rs.Dispose() }
        $data = $mem.ToArray()
        $headers = @{}
        foreach ($key in $resp.Headers.AllKeys) { $headers[$key.ToLowerInvariant()] = $resp.Headers[$key] }
        return @{
            Status  = [int]$resp.StatusCode
            Bytes   = $data
            Text    = [System.Text.Encoding]::UTF8.GetString($data)
            Headers = $headers
        }
    } finally {
        $resp.Close()
    }
}

function Invoke-ScApi {
    # JSON call with the agent token. Throws on a non-2xx status.
    param([hashtable]$Config, [string]$Method = 'GET', [string]$Path, $Body, [int]$TimeoutSec = 30)
    $url = $Config.Base + $Path
    if ($null -ne $Body) {
        $r = Invoke-ScHttp -Method $Method -Url $url -Token $Config.Token -JsonBody (ConvertTo-ScJson $Body) -TimeoutSec $TimeoutSec
    } else {
        $r = Invoke-ScHttp -Method $Method -Url $url -Token $Config.Token -TimeoutSec $TimeoutSec
    }
    if ($r.Status -lt 200 -or $r.Status -ge 300) {
        throw ("{0} {1} -> HTTP {2}" -f $Method, $Path, $r.Status)
    }
    if ($r.Text) {
        try { return (ConvertFrom-Json -InputObject $r.Text) } catch { return $null }
    }
    return $null
}

# --------------------------------------------------------------------------
# Windows-only wrappers. Each one is tiny, so the tests can replace it.
# --------------------------------------------------------------------------

function Get-ScCim {
    param([string]$ClassName, [string]$Filter, [string]$Namespace = 'root\cimv2')
    try {
        if ($Filter) {
            return @(Get-CimInstance -ClassName $ClassName -Namespace $Namespace -Filter $Filter -ErrorAction Stop)
        }
        return @(Get-CimInstance -ClassName $ClassName -Namespace $Namespace -ErrorAction Stop)
    } catch {
        return @()
    }
}

function Get-ScRegValue {
    param([string]$Path, [string]$Name)
    try {
        $item = Get-ItemProperty -LiteralPath $Path -Name $Name -ErrorAction Stop
        return $item.$Name
    } catch {
        return $null
    }
}

function Test-ScRegPath {
    param([string]$Path)
    try { return (Test-Path -LiteralPath $Path) } catch { return $false }
}

function Get-ScRegChildren {
    # Property bags of every direct subkey (used for the Uninstall keys).
    param([string]$Path)
    try {
        return @(Get-ItemProperty -Path (Join-Path $Path '*') -ErrorAction Stop)
    } catch {
        return @()
    }
}

function Get-ScQuserRaw {
    try {
        $cmd = Get-Command -Name 'quser.exe' -ErrorAction Stop
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try { return @(& $cmd.Source 2>$null) } finally { $ErrorActionPreference = $prev }
    } catch {
        return @()
    }
}

function Get-ScLogonEventsRaw {
    # Security log, event 4624, logon types 2 (console) and 10 (RDP), newer
    # than $Since. Bounded: at most 200 events per call.
    param([datetime]$Since)
    $iso = $Since.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [System.Globalization.CultureInfo]::InvariantCulture)
    $xpath = "*[System[(EventID=4624) and TimeCreated[@SystemTime>'$iso']]] and *[EventData[Data[@Name='LogonType']='2' or Data[@Name='LogonType']='10']]"
    $out = @()
    try {
        $events = @(Get-WinEvent -LogName 'Security' -FilterXPath $xpath -MaxEvents 200 -ErrorAction Stop)
    } catch {
        return @()
    }
    foreach ($e in $events) {
        $row = @{ TimeCreated = $e.TimeCreated }
        try {
            $xml = [xml]$e.ToXml()
            foreach ($d in $xml.Event.EventData.Data) { $row[$d.Name] = $d.'#text' }
        } catch {
            continue
        }
        $out += $row
    }
    return $out
}

function Get-ScTcpConnectionCount {
    try {
        $props = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
        return @($props.GetActiveTcpConnections()).Count
    } catch {
        return $null
    }
}

function Get-ScPingMs {
    # Same target as the Linux agent, so latencies are comparable.
    try {
        $ping = New-Object System.Net.NetworkInformation.Ping
        $sum = 0.0
        $n = 0
        for ($i = 0; $i -lt 2; $i++) {
            $reply = $ping.Send('8.8.8.8', 2000)
            if ($reply.Status -eq [System.Net.NetworkInformation.IPStatus]::Success) {
                $sum += [double]$reply.RoundtripTime
                $n++
            }
        }
        $ping.Dispose()
        if ($n -eq 0) { return $null }
        return [math]::Round($sum / $n, 1)
    } catch {
        return $null
    }
}

function Get-ScProcessOwners {
    # pid -> "DOMAIN\user". Needs elevation, which the agent has (SYSTEM).
    $map = @{}
    try {
        foreach ($p in @(Get-Process -IncludeUserName -ErrorAction Stop)) {
            if ($p.UserName) { $map[[int]$p.Id] = "$($p.UserName)" }
        }
    } catch {
        $null = $_
    }
    return $map
}

function Get-ScFirewallProfilesRaw {
    # Effective state (local policy merged with group policy).
    try {
        return @(Get-NetFirewallProfile -PolicyStore ActiveStore -ErrorAction Stop |
                ForEach-Object { @{ Name = "$($_.Name)"; Enabled = ("$($_.Enabled)" -eq 'True' -or "$($_.Enabled)" -eq '1') } })
    } catch {
        return $null
    }
}

function Get-ScDefenderStatusRaw {
    try {
        $s = Get-MpComputerStatus -ErrorAction Stop
        return @{
            AMServiceEnabled          = [bool]$s.AMServiceEnabled
            RealTimeProtectionEnabled = [bool]$s.RealTimeProtectionEnabled
            AntivirusEnabled          = [bool]$s.AntivirusEnabled
            SignatureAgeDays          = [int]$s.AntivirusSignatureAge
            SignatureUpdatedAt        = $s.AntivirusSignatureLastUpdated
        }
    } catch {
        return $null
    }
}

function Get-ScSmbServerConfigRaw {
    try {
        $c = Get-SmbServerConfiguration -ErrorAction Stop
        return @{ EnableSMB1Protocol = [bool]$c.EnableSMB1Protocol }
    } catch {
        return $null
    }
}

function Get-ScLocalAdminMembers {
    # Members of the built-in Administrators group (by SID, so it works on
    # any display language). $null when it cannot be read.
    try {
        return @(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop | ForEach-Object { "$($_.Name)" })
    } catch {
        $null = $_
    }
    try {
        $sid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')
        $name = $sid.Translate([System.Security.Principal.NTAccount]).Value.Split('\')[-1]
        $group = [ADSI]"WinNT://./$name,group"
        $members = @()
        foreach ($m in @($group.Invoke('Members'))) {
            $members += "$($m.GetType().InvokeMember('Name', 'GetProperty', $null, $m, $null))"
        }
        return $members
    } catch {
        return $null
    }
}

function Get-ScSecEditText {
    # "secedit /export" writes an INI whose key names are not localized.
    $tmp = Join-Path (Join-Path $script:ScDataDir 'state') ("secpol-{0}.inf" -f $PID)
    try {
        $exe = Join-Path $env:SystemRoot 'System32\secedit.exe'
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            $null = & $exe /export /cfg $tmp /areas SECURITYPOLICY /quiet 2>$null
        } finally {
            $ErrorActionPreference = $prev
        }
        if (-not (Test-Path -LiteralPath $tmp)) { return $null }
        return [System.IO.File]::ReadAllText($tmp)
    } catch {
        return $null
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
}

function Invoke-ScUpdateSearchRaw {
    # Windows Update Agent COM API. Can take minutes, so it never runs in
    # the tick: the worker starts it in the background, with a timeout.
    $session = New-Object -ComObject Microsoft.Update.Session
    $session.ClientApplicationID = 'sCenter Agent'
    $searcher = $session.CreateUpdateSearcher()
    $result = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
    $out = @()
    foreach ($u in $result.Updates) {
        $kbs = @()
        foreach ($kb in $u.KBArticleIDs) { $kbs += "$kb" }
        $cats = @()
        $catIds = @()
        foreach ($c in $u.Categories) {
            $cats += "$($c.Name)"
            $catIds += "$($c.CategoryID)"
        }
        $out += @{
            Title        = "$($u.Title)"
            UpdateId     = "$($u.Identity.UpdateID)"
            KBs          = $kbs
            MsrcSeverity = "$($u.MsrcSeverity)"
            Categories   = $cats
            CategoryIds  = $catIds
            IsDownloaded = [bool]$u.IsDownloaded
            SizeBytes    = [long]$u.MaxDownloadSize
        }
    }
    return $out
}

function Invoke-ScUpdateInstallRaw {
    # Downloads and installs pending updates one at a time through the
    # Windows Update Agent COM API. Never reboots. $Only is a list of
    # "KB1234567" names or update ids; empty means every pending update.
    # $Log is a script block that receives progress lines.
    param([string[]]$Only, [switch]$Simulate, [scriptblock]$Log)
    $session = New-Object -ComObject Microsoft.Update.Session
    $session.ClientApplicationID = 'sCenter Agent'
    $searcher = $session.CreateUpdateSearcher()
    & $Log '[sCenter] searching for pending updates...'
    $found = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
    $targets = @()
    foreach ($u in $found.Updates) {
        $names = @("$($u.Identity.UpdateID)")
        foreach ($kb in $u.KBArticleIDs) { $names += "KB$kb" }
        $wanted = ($null -eq $Only -or $Only.Count -eq 0)
        foreach ($n in $names) { if ($Only -contains $n) { $wanted = $true } }
        if ($wanted) { $targets += $u }
    }
    $summary = @{ Found = $targets.Count; Installed = 0; Failed = 0; RebootRequired = $false; Simulated = [bool]$Simulate }
    & $Log ("[sCenter] {0} update(s) selected" -f $targets.Count)
    foreach ($u in $targets) {
        $title = "$($u.Title)"
        if ($Simulate) {
            & $Log "  would install: $title"
            continue
        }
        if ($u.InstallationBehavior.CanRequestUserInput) {
            & $Log "  skipped (needs user input): $title"
            $summary.Failed++
            continue
        }
        try {
            if (-not $u.EulaAccepted) { $u.AcceptEula() }
            $coll = New-Object -ComObject Microsoft.Update.UpdateColl
            [void]$coll.Add($u)
            if (-not $u.IsDownloaded) {
                & $Log "  downloading: $title"
                $downloader = $session.CreateUpdateDownloader()
                $downloader.Updates = $coll
                $dl = $downloader.Download()
                if ([int]$dl.ResultCode -ne 2 -and [int]$dl.ResultCode -ne 3) {
                    & $Log ("  download failed (result {0}): {1}" -f [int]$dl.ResultCode, $title)
                    $summary.Failed++
                    continue
                }
            }
            & $Log "  installing: $title"
            $installer = $session.CreateUpdateInstaller()
            $installer.Updates = $coll
            $res = $installer.Install()
            if ($res.RebootRequired) { $summary.RebootRequired = $true }
            if ([int]$res.ResultCode -eq 2 -or [int]$res.ResultCode -eq 3) {
                & $Log "  installed: $title"
                $summary.Installed++
            } else {
                & $Log ("  install failed (result {0}, hresult 0x{1:X8}): {2}" -f [int]$res.ResultCode, [int]$res.HResult, $title)
                $summary.Failed++
            }
        } catch {
            & $Log ("  error: {0}: {1}" -f $title, $_.Exception.Message)
            $summary.Failed++
        }
    }
    return $summary
}

function Get-ScWorkerTaskState {
    try {
        $t = Get-ScheduledTask -TaskPath $script:ScTaskPath -TaskName $script:ScWorkerTaskName -ErrorAction Stop
        return "$($t.State)"
    } catch {
        return $null
    }
}

function Start-ScWorkerTask {
    try {
        Start-ScheduledTask -TaskPath $script:ScTaskPath -TaskName $script:ScWorkerTaskName -ErrorAction Stop
    } catch {
        Write-ScLog ("could not start the worker task: {0}" -f $_.Exception.Message)
    }
}

function Stop-ScWorkerTask {
    try {
        Stop-ScheduledTask -TaskPath $script:ScTaskPath -TaskName $script:ScWorkerTaskName -ErrorAction Stop
    } catch {
        $null = $_
    }
}

function Unregister-ScTasks {
    foreach ($name in @($script:ScWorkerTaskName, $script:ScTickTaskName)) {
        try { Stop-ScheduledTask -TaskPath $script:ScTaskPath -TaskName $name -ErrorAction Stop } catch { $null = $_ }
        try {
            Unregister-ScheduledTask -TaskPath $script:ScTaskPath -TaskName $name -Confirm:$false -ErrorAction Stop
        } catch {
            $null = $_
        }
    }
}

function Stop-ScProcessTree {
    param([System.Diagnostics.Process]$Process)
    try {
        $taskkill = Join-Path "$env:SystemRoot" 'System32\taskkill.exe'
        if ($env:SystemRoot -and (Test-Path -LiteralPath $taskkill)) {
            $null = & $taskkill /T /F /PID $Process.Id 2>$null
        } else {
            $Process.Kill()
        }
    } catch {
        try { $Process.Kill() } catch { $null = $_ }
    }
}

function Get-ScShellPath {
    # The PowerShell executable that is running this script.
    try {
        $path = (Get-Process -Id $PID).Path
        if ($path) { return $path }
    } catch {
        $null = $_
    }
    return (Join-Path $PSHOME 'powershell.exe')
}

# --------------------------------------------------------------------------
# Collectors (pure transformations over the wrappers above)
# --------------------------------------------------------------------------

function Get-ScOsInfo {
    $os = @(Get-ScCim -ClassName 'Win32_OperatingSystem') | Select-Object -First 1
    $cs = @(Get-ScCim -ClassName 'Win32_ComputerSystem') | Select-Object -First 1
    $cv = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $ubr = Get-ScRegValue -Path $cv -Name 'UBR'
    $display = Get-ScRegValue -Path $cv -Name 'DisplayVersion'
    if (-not $display) { $display = Get-ScRegValue -Path $cv -Name 'ReleaseId' }
    $installType = Get-ScRegValue -Path $cv -Name 'InstallationType'
    $edition = Get-ScRegValue -Path $cv -Name 'EditionID'

    $caption = ''
    $version = ''
    $build = ''
    $productType = $null
    $boot = $null
    $totalKB = $null
    $freeKB = $null
    if ($null -ne $os) {
        $caption = ("$($os.Caption)" -replace '^Microsoft\s+', '').Trim()
        $version = "$($os.Version)"
        $build = "$($os.BuildNumber)"
        $productType = $os.ProductType
        $boot = ConvertTo-ScDate $os.LastBootUpTime
        $totalKB = $os.TotalVisibleMemorySize
        $freeKB = $os.FreePhysicalMemory
    }
    $fullBuild = $version
    if ($version -and $null -ne $ubr -and "$ubr" -ne '') { $fullBuild = "$version.$ubr" }
    $release = $caption
    if ($caption -and $display) { $release = "$caption $display" }

    $domain = $null
    $partOfDomain = $false
    $hostname = $env:COMPUTERNAME
    if ($null -ne $cs) {
        if ($cs.DNSHostName) { $hostname = "$($cs.DNSHostName)" }
        $partOfDomain = ("$($cs.PartOfDomain)" -eq 'True')
        if ($cs.Domain) { $domain = "$($cs.Domain)" }
    }
    if (-not $hostname) {
        try { $hostname = [System.Net.Dns]::GetHostName() } catch { $hostname = 'unknown' }
    }

    $uptime = $null
    if ($null -ne $boot) {
        $uptime = [long][math]::Max(0, ((Get-Date) - $boot).TotalSeconds)
    }
    return @{
        Hostname     = $hostname
        Caption      = $caption
        OsRelease    = $release
        Version      = $version
        Build        = $build
        Ubr          = $ubr
        FullBuild    = $fullBuild
        Display      = $display
        Edition      = $edition
        InstallType  = $installType
        ProductType  = $productType
        Domain       = $domain
        PartOfDomain = $partOfDomain
        BootAt       = $boot
        UptimeSec    = $uptime
        RamTotalKB   = $totalKB
        RamFreeKB    = $freeKB
    }
}

function Get-ScCpuInfo {
    $cpus = @(Get-ScCim -ClassName 'Win32_Processor')
    if ($cpus.Count -eq 0) { return @{ Model = $null; Cores = $null; MHz = $null; Pct = $null } }
    $cores = 0
    $loads = @()
    foreach ($c in $cpus) {
        $cores += [int](ConvertTo-ScLong $c.NumberOfLogicalProcessors)
        if ($null -ne $c.LoadPercentage -and "$($c.LoadPercentage)" -ne '') { $loads += [double]$c.LoadPercentage }
    }
    $pct = $null
    if ($loads.Count -gt 0) {
        $pct = [math]::Round((($loads | Measure-Object -Average).Average), 1)
        $pct = [math]::Min(100, [math]::Max(0, $pct))
    }
    $mhz = $null
    if ($null -ne $cpus[0].MaxClockSpeed) { $mhz = [double]$cpus[0].MaxClockSpeed }
    return @{
        Model = (ConvertTo-ScText ("$($cpus[0].Name)".Trim()) 255)
        Cores = $cores
        MHz   = $mhz
        Pct   = $pct
    }
}

function Get-ScMemoryInfo {
    param($Os)
    $total = ConvertTo-ScLong $Os.RamTotalKB
    $free = ConvertTo-ScLong $Os.RamFreeKB
    $used = [math]::Max([long]0, $total - $free)
    $cached = $null
    $perf = @(Get-ScCim -ClassName 'Win32_PerfFormattedData_PerfOS_Memory') | Select-Object -First 1
    if ($null -ne $perf) {
        $bytes = (ConvertTo-ScLong $perf.StandbyCacheCoreBytes) + (ConvertTo-ScLong $perf.StandbyCacheNormalPriorityBytes) + (ConvertTo-ScLong $perf.StandbyCacheReserveBytes)
        $cached = [long][math]::Floor($bytes / 1024)
    }
    $swapTotal = [long]0
    $swapUsed = [long]0
    foreach ($pf in @(Get-ScCim -ClassName 'Win32_PageFileUsage')) {
        $swapTotal += (ConvertTo-ScLong $pf.AllocatedBaseSize) * 1024
        $swapUsed += (ConvertTo-ScLong $pf.CurrentUsage) * 1024
    }
    return @{ TotalKB = $total; UsedKB = $used; CachedKB = $cached; SwapTotalKB = $swapTotal; SwapUsedKB = $swapUsed }
}

function Get-ScFilesystems {
    $out = @()
    foreach ($d in @(Get-ScCim -ClassName 'Win32_LogicalDisk' -Filter 'DriveType=3')) {
        $size = ConvertTo-ScLong $d.Size
        if ($size -le 0) { continue }
        $free = ConvertTo-ScLong $d.FreeSpace
        $out += [ordered]@{
            mount       = (ConvertTo-ScText $d.DeviceID 255)
            fs          = (ConvertTo-ScText $d.FileSystem 64)
            totalKB     = [long][math]::Floor($size / 1024)
            usedKB      = [long][math]::Floor([math]::Max([long]0, $size - $free) / 1024)
            inodesTotal = $null
            inodesUsed  = $null
        }
        if ($out.Count -ge 50) { break }
    }
    return $out
}

function Get-ScInterfaces {
    # Raw counters are cumulative bytes, like /proc/net/dev on Linux.
    $out = @()
    foreach ($n in @(Get-ScCim -ClassName 'Win32_PerfRawData_Tcpip_NetworkInterface')) {
        $name = "$($n.Name)"
        if (-not $name -or $name -match 'isatap|Teredo|Loopback|6to4') { continue }
        $out += [ordered]@{
            name    = (ConvertTo-ScText $name 40)
            rxBytes = (ConvertTo-ScLong $n.BytesReceivedPersec)
            txBytes = (ConvertTo-ScLong $n.BytesSentPersec)
        }
        if ($out.Count -ge 50) { break }
    }
    return $out
}

function Get-ScPrimaryIp {
    foreach ($a in @(Get-ScCim -ClassName 'Win32_NetworkAdapterConfiguration' -Filter 'IPEnabled=True')) {
        if ($null -eq $a.DefaultIPGateway -or @($a.DefaultIPGateway).Count -eq 0) { continue }
        foreach ($ip in @($a.IPAddress)) {
            if ("$ip" -match '^\d{1,3}(\.\d{1,3}){3}$') { return "$ip" }
        }
    }
    return $null
}

function Get-ScPublicIp {
    # One call to the same echo endpoint the Linux agent uses. The address
    # family is whatever route Windows picks.
    param([hashtable]$Config)
    $result = @{ V4 = $null; V6 = $null }
    try {
        $r = Invoke-ScHttp -Method 'GET' -Url ($Config.Base + '/api/agent/echo-ip') -TimeoutSec 6
        if ($r.Status -eq 200) {
            $ip = ConvertTo-ScText ($r.Text -replace '\s', '') 45
            if ($ip -match '^\d{1,3}(\.\d{1,3}){3}$') { $result.V4 = $ip }
            elseif ($ip -match '^[0-9A-Fa-f:.]+$' -and $ip.Contains(':')) { $result.V6 = $ip }
        }
    } catch {
        $null = $_
    }
    return $result
}

function Get-ScProcesses {
    param([long]$RamTotalKB, [int]$Cores)
    $procs = @(Get-ScCim -ClassName 'Win32_Process')
    if ($procs.Count -eq 0) { return @() }
    $cpu = @{}
    foreach ($p in @(Get-ScCim -ClassName 'Win32_PerfFormattedData_PerfProc_Process')) {
        if ("$($p.Name)" -eq '_Total' -or "$($p.Name)" -eq 'Idle') { continue }
        $cpu[[int](ConvertTo-ScLong $p.IDProcess)] = [double](ConvertTo-ScLong $p.PercentProcessorTime)
    }
    $owners = Get-ScProcessOwners
    if ($Cores -lt 1) { $Cores = 1 }
    $rows = @()
    foreach ($p in $procs) {
        $id = [int](ConvertTo-ScLong $p.ProcessId)
        if ($id -eq 0) { continue }
        $rssKB = [long][math]::Floor((ConvertTo-ScLong $p.WorkingSetSize) / 1024)
        $cpuPct = 0.0
        if ($cpu.ContainsKey($id)) { $cpuPct = [math]::Round($cpu[$id] / $Cores, 1) }
        $memPct = 0.0
        if ($RamTotalKB -gt 0) { $memPct = [math]::Round(($rssKB * 100.0) / $RamTotalKB, 1) }
        $user = ''
        if ($owners.ContainsKey($id)) { $user = $owners[$id] }
        $cmd = "$($p.CommandLine)"
        if (-not $cmd) { $cmd = "$($p.Name)" }
        $rows += [ordered]@{
            pid    = $id
            ppid   = [int](ConvertTo-ScLong $p.ParentProcessId)
            user   = (ConvertTo-ScText $user 40)
            cpuPct = $cpuPct
            memPct = $memPct
            rssKB  = $rssKB
            cmd    = (ConvertTo-ScText $cmd 500)
        }
    }
    return @($rows | Sort-Object -Property @{ Expression = { $_.cpuPct }; Descending = $true }, @{ Expression = { $_.rssKB }; Descending = $true } |
            Select-Object -First $script:ScTopProcesses)
}

function ConvertFrom-ScQuser {
    # Parses "quser" output without relying on the (localized) header.
    #  USERNAME   SESSIONNAME   ID  STATE   IDLE TIME  LOGON TIME
    # >administrator rdp-tcp#0   2  Active       .     1/31/2024 8:30 AM
    #  jsmith                    3  Disc      1+02:13  1/30/2024 5:02 PM
    param([string[]]$Lines)
    $out = @()
    $first = $true
    foreach ($raw in @($Lines)) {
        $line = "$raw"
        if ($first) { $first = $false; continue }
        if (-not $line.Trim()) { continue }
        $m = [regex]::Match($line, '^[ >]?(\S+)\s+(?:(\S+)\s+)?(\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$')
        if (-not $m.Success) { continue }
        $session = $m.Groups[2].Value
        if (-not $session) { $session = 'disconnected' }
        $loginAt = ''
        $when = [datetime]::MinValue
        if ([datetime]::TryParse($m.Groups[6].Value, [ref]$when)) { $loginAt = ConvertTo-ScIso $when }
        $from = 'console'
        if ($session -match '^rdp') { $from = 'rdp' } elseif ($session -eq 'disconnected') { $from = '' }
        $out += [ordered]@{
            user    = (ConvertTo-ScText $m.Groups[1].Value 64)
            tty     = (ConvertTo-ScText $session 64)
            from    = $from
            loginAt = (ConvertTo-ScText $loginAt 40)
        }
        if ($out.Count -ge 200) { break }
    }
    return $out
}

function Convert-ScLogonEvents {
    # Keeps administrator logons only and removes the duplicate that
    # Windows writes for a split (UAC) token.
    param([object[]]$Events, [string[]]$AdminNames)
    $admins = @{}
    foreach ($a in @($AdminNames)) {
        if ($a) { $admins[("$a".Split('\')[-1]).ToLowerInvariant()] = $true }
    }
    $seen = @{}
    $out = @()
    foreach ($e in @($Events)) {
        if ($null -eq $e) { continue }
        $sid = "$($e['TargetUserSid'])"
        # Window Manager (S-1-5-90-*) and Font Driver Host (S-1-5-96-*) also
        # log on with type 2; they are not people.
        if ($sid -match '^S-1-5-9[06]-') { continue }
        $user = "$($e['TargetUserName'])"
        if (-not $user) { continue }
        $isAdmin = $false
        if ("$($e['ElevatedToken'])" -eq '%%1842') { $isAdmin = $true }
        if ($sid -match '-500$') { $isAdmin = $true }
        if ($admins.ContainsKey($user.ToLowerInvariant())) { $isAdmin = $true }
        if (-not $isAdmin) { continue }
        $at = ConvertTo-ScDate $e['TimeCreated']
        if ($null -eq $at) { continue }
        $via = 'console'
        if ("$($e['LogonType'])" -eq '10') { $via = 'rdp' }
        $from = "$($e['IpAddress'])"
        if ($from -eq '-' -or $from -eq '::1' -or $from -eq '127.0.0.1') { $from = '' }
        $domain = "$($e['TargetDomainName'])"
        $who = $user
        if ($domain) { $who = "$domain\$user" }
        $key = '{0}|{1}|{2}' -f $who.ToLowerInvariant(), $via, (ConvertTo-ScIso $at)
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $out += [ordered]@{
            at     = (ConvertTo-ScIso $at)
            via    = $via
            from   = (ConvertTo-ScText $from 255)
            status = 'ok'
            user   = (ConvertTo-ScText $who 120)
        }
    }
    return @($out | Sort-Object -Property { $_.at } | Select-Object -Last 100)
}

function Get-ScRecentAdminLogons {
    # A state file keeps the time of the newest event already reported. The
    # first run only records "now" and sends nothing, like the Linux agent.
    $last = ConvertTo-ScDate (Read-ScStateText 'logons.cursor')
    $now = (Get-Date).ToUniversalTime()
    if ($null -eq $last) {
        Write-ScStateText 'logons.cursor' (ConvertTo-ScIso $now)
        return @()
    }
    $floor = $now.AddHours(-24)
    if ($last -lt $floor) { $last = $floor }
    $events = @(Get-ScLogonEventsRaw -Since $last)
    $logons = @(Convert-ScLogonEvents -Events $events -AdminNames (Get-ScLocalAdminMembers))
    $newest = $last
    foreach ($e in $events) {
        $t = ConvertTo-ScDate $e['TimeCreated']
        if ($null -ne $t -and $t.ToUniversalTime() -gt $newest) { $newest = $t.ToUniversalTime() }
    }
    # One second past the newest event, since the log filter is "newer than".
    if ($events.Count -gt 0) { $newest = $newest.AddSeconds(1) }
    Write-ScStateText 'logons.cursor' (ConvertTo-ScIso $newest)
    return $logons
}

function Get-ScPendingRebootState {
    # Pure decision over the three classic registry markers.
    param([bool]$CbsRebootPending, [bool]$WuRebootRequired, $PendingFileRenames)
    $reasons = @()
    if ($CbsRebootPending) { $reasons += 'Component Based Servicing' }
    if ($WuRebootRequired) { $reasons += 'Windows Update' }
    $renames = @($PendingFileRenames | Where-Object { $null -ne $_ -and "$_".Trim() -ne '' })
    if ($renames.Count -gt 0) { $reasons += 'Pending file rename operations' }
    return @{ Required = ($reasons.Count -gt 0); Reasons = $reasons }
}

function Get-ScPendingReboot {
    $cbs = Test-ScRegPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
    $wu = Test-ScRegPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'
    $pfro = Get-ScRegValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager' -Name 'PendingFileRenameOperations'
    return (Get-ScPendingRebootState -CbsRebootPending $cbs -WuRebootRequired $wu -PendingFileRenames $pfro)
}

function Get-ScServices {
    # Automatic services that are not running (trigger-start and known
    # start-then-stop services excluded), plus IIS, SQL Server and RDP
    # whenever they are installed.
    $out = @()
    foreach ($s in @(Get-ScCim -ClassName 'Win32_Service')) {
        $name = "$($s.Name)"
        if (-not $name) { continue }
        $running = ("$($s.State)" -eq 'Running')
        $notable = ($name -match '^(W3SVC|WAS|MSSQLSERVER|MSSQL\$.+|SQLSERVERAGENT|SQLAgent\$.+|TermService)$')
        $auto = ("$($s.StartMode)" -eq 'Auto')
        $include = $notable
        if (-not $include -and $auto -and -not $running) {
            $base = ($name -replace '_[0-9a-f]{4,8}$', '')
            if ($script:ScServiceNoise -contains $base) { continue }
            if ($name -match '^clr_optimization') { continue }
            if (Test-ScRegPath "HKLM:\SYSTEM\CurrentControlSet\Services\$name\TriggerInfo") { continue }
            $include = $true
        }
        if (-not $include) { continue }
        $out += [ordered]@{
            name        = (ConvertTo-ScText $name 200)
            running     = $running
            installed   = $true
            monitored   = $auto
            displayName = (ConvertTo-ScText $s.DisplayName 200)
        }
        if ($out.Count -ge 500) { break }
    }
    return $out
}

function Convert-ScUninstallEntries {
    # Registry Uninstall entries -> software inventory. Skips system
    # components, patches and entries without a display name.
    param([object[]]$Entries, [string]$Arch)
    $out = @()
    foreach ($e in @($Entries)) {
        if ($null -eq $e) { continue }
        $name = "$($e.DisplayName)".Trim()
        if (-not $name) { continue }
        if ("$($e.SystemComponent)" -eq '1') { continue }
        if ("$($e.ParentKeyName)") { continue }
        if ("$($e.ReleaseType)" -match '^(Update|Hotfix|Security Update)$') { continue }
        $out += [ordered]@{
            name      = (ConvertTo-ScText $name 200)
            version   = (ConvertTo-ScText "$($e.DisplayVersion)".Trim() 80)
            publisher = (ConvertTo-ScText "$($e.Publisher)".Trim() 120)
            arch      = $Arch
        }
    }
    return $out
}

function Get-ScSoftwareInventory {
    $all = @()
    $all += @(Convert-ScUninstallEntries -Entries (Get-ScRegChildren 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall') -Arch 'x64')
    $all += @(Convert-ScUninstallEntries -Entries (Get-ScRegChildren 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') -Arch 'x86')
    $seen = @{}
    $out = @()
    foreach ($item in @($all | Sort-Object -Property { $_.name })) {
        $key = ('{0}|{1}|{2}' -f $item.name, $item.version, $item.arch).ToLowerInvariant()
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $out += $item
        if ($out.Count -ge 2000) { break }
    }
    return $out
}

function Get-ScHotfixes {
    $out = @()
    foreach ($h in @(Get-ScCim -ClassName 'Win32_QuickFixEngineering')) {
        $id = "$($h.HotFixID)".Trim()
        if (-not $id) { continue }
        $on = ConvertTo-ScDate $h.InstalledOn
        $out += [ordered]@{
            id          = (ConvertTo-ScText $id 40)
            description = (ConvertTo-ScText $h.Description 120)
            installedOn = (ConvertTo-ScIso $on)
        }
        if ($out.Count -ge 2000) { break }
    }
    return @($out | Sort-Object -Property { $_.id })
}

# --------------------------------------------------------------------------
# Security baseline (Windows equivalent of build_security_json)
# --------------------------------------------------------------------------

function New-ScCheck {
    param([string]$Id, [string]$Label, [string]$Severity, [string]$Status, $Found, $Expected, $Detail)
    $c = [ordered]@{
        id       = $Id
        label    = (ConvertTo-ScText $Label 120)
        severity = $Severity
        status   = $Status
        found    = $null
        expected = $null
        detail   = $null
    }
    if ($null -ne $Found) { $c.found = ConvertTo-ScText $Found 500 }
    if ($null -ne $Expected) { $c.expected = ConvertTo-ScText $Expected 120 }
    if ($null -ne $Detail -and "$Detail" -ne '') { $c.detail = ConvertTo-ScText $Detail 500 }
    return $c
}

function ConvertFrom-ScSecEdit {
    # "Key = value" lines of the [System Access] section -> hashtable.
    param([string]$Text)
    $map = @{}
    foreach ($line in @("$Text" -split "`r?`n")) {
        $m = [regex]::Match($line, '^\s*([A-Za-z]+)\s*=\s*(-?\d+)\s*$')
        if ($m.Success) { $map[$m.Groups[1].Value] = [int]$m.Groups[2].Value }
    }
    return $map
}

function Get-ScTlsLegacyState {
    # Server side of SCHANNEL. An absent value means "OS default": TLS 1.0
    # and 1.1 are on by default before build 26100 (Server 2025).
    param($Tls10Enabled, $Tls11Enabled, [int]$Build)
    $defaultOn = ($Build -lt 26100)
    $on = @()
    foreach ($pair in @(@('TLS 1.0', $Tls10Enabled), @('TLS 1.1', $Tls11Enabled))) {
        $value = $pair[1]
        $enabled = $defaultOn
        if ($null -ne $value -and "$value" -ne '') { $enabled = ([long]$value -ne 0) }
        if ($enabled) { $on += $pair[0] }
    }
    return $on
}

function Get-ScRdpState {
    param($DenyPolicy, $DenyLocal, $NlaPolicy, $NlaLocal)
    $deny = $DenyLocal
    if ($null -ne $DenyPolicy) { $deny = $DenyPolicy }
    $nla = $NlaLocal
    if ($null -ne $NlaPolicy) { $nla = $NlaPolicy }
    # fDenyTSConnections absent means RDP is off (the Windows default).
    $enabled = ($null -ne $deny -and [int]$deny -eq 0)
    $nlaOn = ($null -ne $nla -and [int]$nla -eq 1)
    return @{ Enabled = $enabled; Nla = $nlaOn }
}

function Get-ScSecurityChecks {
    param([int]$Build)
    $checks = @()

    # Firewall profiles
    $fw = Get-ScFirewallProfilesRaw
    if ($null -eq $fw) {
        $fw = @()
        $root = 'HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy'
        foreach ($p in @(@('Domain', 'DomainProfile'), @('Private', 'StandardProfile'), @('Public', 'PublicProfile'))) {
            $v = Get-ScRegValue -Path "$root\$($p[1])" -Name 'EnableFirewall'
            if ($null -ne $v) { $fw += @{ Name = $p[0]; Enabled = ([int]$v -eq 1) } }
        }
    }
    if (@($fw).Count -eq 0) {
        $checks += New-ScCheck 'win_firewall_profiles' 'Windows Firewall: all profiles on' 'high' 'unknown' $null 'Domain, Private, Public: on' 'could not read the firewall profiles'
    } else {
        $off = @($fw | Where-Object { -not $_.Enabled } | ForEach-Object { $_.Name })
        $found = (@($fw | ForEach-Object { '{0}={1}' -f $_.Name, $(if ($_.Enabled) { 'on' } else { 'off' }) }) -join ', ')
        $status = 'pass'
        if ($off.Count -gt 0) { $status = 'fail' }
        $checks += New-ScCheck 'win_firewall_profiles' 'Windows Firewall: all profiles on' 'high' $status $found 'Domain, Private, Public: on' $null
    }

    # Microsoft Defender
    $def = Get-ScDefenderStatusRaw
    if ($null -eq $def) {
        $note = 'Microsoft Defender is not available (not installed, or replaced by another antivirus)'
        $checks += New-ScCheck 'win_defender_realtime' 'Microsoft Defender: real-time protection' 'high' 'unknown' $null 'on' $note
        $checks += New-ScCheck 'win_defender_signatures' 'Microsoft Defender: signature age' 'medium' 'unknown' $null '<= 7 days' $note
    } else {
        $status = 'fail'
        $found = 'off'
        if ($def.RealTimeProtectionEnabled) { $status = 'pass'; $found = 'on' }
        $checks += New-ScCheck 'win_defender_realtime' 'Microsoft Defender: real-time protection' 'high' $status $found 'on' $null
        $age = [int]$def.SignatureAgeDays
        $status = 'pass'
        if ($age -gt 7) { $status = 'fail' }
        $checks += New-ScCheck 'win_defender_signatures' 'Microsoft Defender: signature age' 'medium' $status "$age days" '<= 7 days' $null
    }

    # RDP + NLA
    $ts = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server'
    $tsPol = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services'
    $rdp = Get-ScRdpState -DenyPolicy (Get-ScRegValue $tsPol 'fDenyTSConnections') -DenyLocal (Get-ScRegValue $ts 'fDenyTSConnections') `
        -NlaPolicy (Get-ScRegValue $tsPol 'UserAuthentication') -NlaLocal (Get-ScRegValue "$ts\WinStations\RDP-Tcp" 'UserAuthentication')
    if (-not $rdp.Enabled) {
        $checks += New-ScCheck 'win_rdp_nla' 'Remote Desktop: Network Level Authentication' 'high' 'pass' 'RDP disabled' 'RDP disabled, or NLA required' $null
    } elseif ($rdp.Nla) {
        $checks += New-ScCheck 'win_rdp_nla' 'Remote Desktop: Network Level Authentication' 'high' 'pass' 'RDP enabled, NLA required' 'RDP disabled, or NLA required' $null
    } else {
        $checks += New-ScCheck 'win_rdp_nla' 'Remote Desktop: Network Level Authentication' 'high' 'fail' 'RDP enabled, NLA not required' 'RDP disabled, or NLA required' $null
    }

    # SMBv1
    $smb = Get-ScSmbServerConfigRaw
    $smb1 = $null
    if ($null -ne $smb) {
        $smb1 = [bool]$smb.EnableSMB1Protocol
    } else {
        $v = Get-ScRegValue 'HKLM:\SYSTEM\CurrentControlSet\Services\LanmanServer\Parameters' 'SMB1'
        if ($null -ne $v) { $smb1 = ([int]$v -ne 0) }
    }
    if ($null -eq $smb1) {
        $checks += New-ScCheck 'win_smb1_disabled' 'SMBv1 server protocol disabled' 'high' 'unknown' $null 'disabled' 'could not read the SMB server configuration'
    } elseif ($smb1) {
        $checks += New-ScCheck 'win_smb1_disabled' 'SMBv1 server protocol disabled' 'high' 'fail' 'enabled' 'disabled' $null
    } else {
        $checks += New-ScCheck 'win_smb1_disabled' 'SMBv1 server protocol disabled' 'high' 'pass' 'disabled' 'disabled' $null
    }

    # Automatic updates policy
    $au = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
    $noAuto = Get-ScRegValue $au 'NoAutoUpdate'
    $auOptions = Get-ScRegValue $au 'AUOptions'
    $wuStart = Get-ScRegValue 'HKLM:\SYSTEM\CurrentControlSet\Services\wuauserv' 'Start'
    if ($null -ne $wuStart -and [int]$wuStart -eq 4) {
        $checks += New-ScCheck 'win_auto_updates' 'Automatic updates' 'medium' 'fail' 'Windows Update service disabled' 'automatic install' $null
    } elseif ($null -ne $noAuto -and [int]$noAuto -eq 1) {
        $checks += New-ScCheck 'win_auto_updates' 'Automatic updates' 'medium' 'fail' 'disabled by policy (NoAutoUpdate=1)' 'automatic install' $null
    } elseif ($null -ne $auOptions -and [int]$auOptions -ne 4) {
        $checks += New-ScCheck 'win_auto_updates' 'Automatic updates' 'medium' 'warn' "policy AUOptions=$auOptions (updates are not installed automatically)" 'automatic install' $null
    } elseif ($null -ne $auOptions) {
        $checks += New-ScCheck 'win_auto_updates' 'Automatic updates' 'medium' 'pass' 'policy AUOptions=4 (automatic install)' 'automatic install' $null
    } else {
        $checks += New-ScCheck 'win_auto_updates' 'Automatic updates' 'medium' 'pass' 'no policy (Windows default)' 'automatic install' 'no update policy is set; the Windows default applies'
    }

    # Local Administrators
    $members = Get-ScLocalAdminMembers
    if ($null -eq $members) {
        $checks += New-ScCheck 'win_admins_count' 'Local Administrators group size' 'medium' 'unknown' $null '<= 3 members' 'could not list the group (a domain controller has no local groups)'
    } else {
        $count = @($members).Count
        $status = 'pass'
        if ($count -gt 3) { $status = 'warn' }
        $names = (@($members | Select-Object -First 10) -join ', ')
        $checks += New-ScCheck 'win_admins_count' 'Local Administrators group size' 'medium' $status "$count members" '<= 3 members' $names
    }

    # Guest account
    $guest = @(Get-ScCim -ClassName 'Win32_UserAccount' -Filter 'LocalAccount=True') | Where-Object { "$($_.SID)" -match '-501$' } | Select-Object -First 1
    if ($null -eq $guest) {
        $checks += New-ScCheck 'win_guest_disabled' 'Guest account disabled' 'medium' 'unknown' $null 'disabled' 'guest account not found'
    } elseif ("$($guest.Disabled)" -eq 'True') {
        $checks += New-ScCheck 'win_guest_disabled' 'Guest account disabled' 'medium' 'pass' 'disabled' 'disabled' $null
    } else {
        $checks += New-ScCheck 'win_guest_disabled' 'Guest account disabled' 'medium' 'fail' 'enabled' 'disabled' $null
    }

    # Password policy and lockout
    $pol = ConvertFrom-ScSecEdit (Get-ScSecEditText)
    if ($pol.Count -eq 0) {
        $checks += New-ScCheck 'win_password_policy' 'Password policy' 'medium' 'unknown' $null 'length >= 8, complexity on' 'could not export the local security policy'
        $checks += New-ScCheck 'win_account_lockout' 'Account lockout' 'medium' 'unknown' $null 'locks after 1 to 10 attempts' 'could not export the local security policy'
    } else {
        $len = 0
        if ($pol.ContainsKey('MinimumPasswordLength')) { $len = $pol['MinimumPasswordLength'] }
        $complex = 0
        if ($pol.ContainsKey('PasswordComplexity')) { $complex = $pol['PasswordComplexity'] }
        $status = 'pass'
        if ($len -lt 8 -or $complex -ne 1) { $status = 'fail' }
        $found = 'length >= {0}, complexity {1}' -f $len, $(if ($complex -eq 1) { 'on' } else { 'off' })
        $checks += New-ScCheck 'win_password_policy' 'Password policy' 'medium' $status $found 'length >= 8, complexity on' $null
        $bad = 0
        if ($pol.ContainsKey('LockoutBadCount')) { $bad = $pol['LockoutBadCount'] }
        $status = 'pass'
        $found = "locks after $bad attempts"
        if ($bad -le 0) { $status = 'fail'; $found = 'never locks' } elseif ($bad -gt 10) { $status = 'warn' }
        $checks += New-ScCheck 'win_account_lockout' 'Account lockout' 'medium' $status $found 'locks after 1 to 10 attempts' $null
    }

    # BitLocker on the system drive
    $sysDrive = "$env:SystemDrive"
    if (-not $sysDrive) { $sysDrive = 'C:' }
    $vols = @(Get-ScCim -ClassName 'Win32_EncryptableVolume' -Namespace 'root\cimv2\Security\MicrosoftVolumeEncryption')
    $vol = $vols | Where-Object { "$($_.DriveLetter)" -eq $sysDrive } | Select-Object -First 1
    if ($null -eq $vol) {
        $checks += New-ScCheck 'win_bitlocker' 'BitLocker on the system drive' 'low' 'unknown' $null 'protection on' 'BitLocker is not available on this machine'
    } elseif ([int](ConvertTo-ScLong $vol.ProtectionStatus) -eq 1) {
        $checks += New-ScCheck 'win_bitlocker' 'BitLocker on the system drive' 'low' 'pass' "$sysDrive protection on" 'protection on' $null
    } else {
        $checks += New-ScCheck 'win_bitlocker' 'BitLocker on the system drive' 'low' 'warn' "$sysDrive protection off" 'protection on' $null
    }

    # TLS 1.0 / 1.1 (server side)
    $sch = 'HKLM:\SYSTEM\CurrentControlSet\Control\SecurityProviders\SCHANNEL\Protocols'
    $legacy = @(Get-ScTlsLegacyState -Tls10Enabled (Get-ScRegValue "$sch\TLS 1.0\Server" 'Enabled') -Tls11Enabled (Get-ScRegValue "$sch\TLS 1.1\Server" 'Enabled') -Build $Build)
    if ($legacy.Count -gt 0) {
        $checks += New-ScCheck 'win_tls_legacy' 'TLS 1.0 and 1.1 disabled' 'medium' 'fail' (($legacy -join ', ') + ' enabled') 'disabled' $null
    } else {
        $checks += New-ScCheck 'win_tls_legacy' 'TLS 1.0 and 1.1 disabled' 'medium' 'pass' 'disabled' 'disabled' $null
    }

    return $checks
}

function Get-ScSecurityAudit {
    # Cached like the Linux agent: runs every 10 minutes, $null in between.
    param([int]$Build)
    if ((Get-ScStateAgeSec 'security.ts') -lt $script:ScSecurityCacheSec) { return $null }
    $checks = @(Get-ScSecurityChecks -Build $Build)
    Set-ScStateNow 'security.ts'
    return [ordered]@{
        collectedAt = (ConvertTo-ScIso (Get-Date))
        version     = 1
        checks      = $checks
    }
}

# --------------------------------------------------------------------------
# Pending Windows updates (search runs in the background, tick reads a cache)
# --------------------------------------------------------------------------

function Convert-ScUpdateScan {
    param([object[]]$Raw, [datetime]$Now, [string]$ErrorText)
    $updates = @()
    foreach ($u in @($Raw)) {
        if ($null -eq $u) { continue }
        $kbs = @($u.KBs)
        $name = "$($u.UpdateId)"
        if ($kbs.Count -gt 0 -and "$($kbs[0])") { $name = "KB$($kbs[0])" }
        if (-not $name) { continue }
        $catIds = @($u.CategoryIds | ForEach-Object { "$_".ToLowerInvariant() })
        $severity = "$($u.MsrcSeverity)"
        $security = ($catIds -contains $script:ScWuSecurityCategory) -or ($catIds -contains $script:ScWuCriticalCategory) -or [bool]$severity
        $repo = (@($u.Categories) -join ', ')
        $item = [ordered]@{
            name      = (ConvertTo-ScText $name 200)
            current   = $null
            available = (ConvertTo-ScText $u.Title 120)
            repo      = $null
            security  = [bool]$security
            title     = (ConvertTo-ScText $u.Title 300)
            severity  = $null
            sizeBytes = (ConvertTo-ScLong $u.SizeBytes)
        }
        if ($repo) { $item.repo = ConvertTo-ScText $repo 120 }
        if ($severity) { $item.severity = ConvertTo-ScText $severity 40 }
        $updates += $item
        if ($updates.Count -ge 5000) { break }
    }
    $report = [ordered]@{
        collectedAt     = (ConvertTo-ScIso $Now)
        lastRefreshedAt = (ConvertTo-ScIso $Now)
        manager         = 'windows-update'
        distro          = 'windows'
        updates         = $updates
        error           = $null
    }
    if ($ErrorText) { $report.error = ConvertTo-ScText $ErrorText 500 }
    return $report
}

function Invoke-ScUpdateScanToCache {
    # Runs the (slow) search and stores the report. Called in a background
    # runspace by the worker.
    $now = Get-Date
    try {
        $raw = @(Invoke-ScUpdateSearchRaw)
        $report = Convert-ScUpdateScan -Raw $raw -Now $now
    } catch {
        $report = Convert-ScUpdateScan -Raw @() -Now $now -ErrorText ("Windows Update search failed: {0}" -f $_.Exception.Message)
    }
    Write-ScStateText 'updates.json' (ConvertTo-ScJson $report)
    Set-ScStateNow 'updates.scan.ts'
    Remove-ScState 'updates.sent.ts'
    Remove-ScState 'updates.force'
}

function Test-ScUpdateScanDue {
    if (Test-Path -LiteralPath (Get-ScStatePath 'updates.force')) { return $true }
    return ((Get-ScStateAgeSec 'updates.scan.ts') -ge $script:ScUpdatesRefreshSec)
}

function Start-ScUpdateScan {
    # Background runspace inside the worker process. $ScriptPath is this file.
    param([string]$ScriptPath, [string]$DataDir)
    if ($null -ne $script:ScScan) { return }
    $ps = [powershell]::Create()
    [void]$ps.AddScript('param($p, $d) . $p lib; $script:ScDataDir = $d; Invoke-ScUpdateScanToCache').AddArgument($ScriptPath).AddArgument($DataDir)
    $script:ScScan = @{ Shell = $ps; Handle = $ps.BeginInvoke(); StartedAt = Get-Date }
}

function Update-ScUpdateScan {
    # Called on every worker loop. Returns 'idle', 'running', 'done' or 'timeout'.
    if ($null -eq $script:ScScan) { return 'idle' }
    $scan = $script:ScScan
    if ($scan.Handle.IsCompleted) {
        try { [void]$scan.Shell.EndInvoke($scan.Handle) } catch { Write-ScLog ("update scan failed: {0}" -f $_.Exception.Message) }
        try { $scan.Shell.Dispose() } catch { $null = $_ }
        $script:ScScan = $null
        return 'done'
    }
    if (((Get-Date) - $scan.StartedAt).TotalSeconds -gt $script:ScUpdatesScanTimeoutSec) {
        try { [void]$scan.Shell.BeginStop($null, $null) } catch { $null = $_ }
        $script:ScScan = $null
        $report = Convert-ScUpdateScan -Raw @() -Now (Get-Date) -ErrorText 'Windows Update search timed out'
        Write-ScStateText 'updates.json' (ConvertTo-ScJson $report)
        Set-ScStateNow 'updates.scan.ts'
        Remove-ScState 'updates.sent.ts'
        Remove-ScState 'updates.force'
        Write-ScLog 'update scan timed out'
        return 'timeout'
    }
    return 'running'
}

function Get-ScPackageUpdatesForHeartbeat {
    # Sends the cached report once an hour (and right after a new scan),
    # $null in between, like the Linux agent.
    if ((Get-ScStateAgeSec 'updates.sent.ts') -lt $script:ScUpdatesSendSec) { return $null }
    $raw = Read-ScStateText 'updates.json'
    if (-not $raw) { return $null }
    try {
        $report = ConvertFrom-Json -InputObject $raw
    } catch {
        return $null
    }
    $updates = @()
    foreach ($u in @($report.updates)) {
        if ($null -eq $u) { continue }
        $updates += [ordered]@{
            name      = "$($u.name)"
            current   = $null
            available = "$($u.available)"
            repo      = $u.repo
            security  = [bool]$u.security
            title     = $u.title
            severity  = $u.severity
            sizeBytes = $u.sizeBytes
        }
    }
    Set-ScStateNow 'updates.sent.ts'
    return [ordered]@{
        collectedAt     = (ConvertTo-ScIso (Get-Date))
        lastRefreshedAt = $report.lastRefreshedAt
        manager         = 'windows-update'
        distro          = 'windows'
        updates         = $updates
        error           = $report.error
    }
}

# --------------------------------------------------------------------------
# Heartbeat
# --------------------------------------------------------------------------

function Invoke-ScSafe {
    # Runs a collector; a failure yields $Default instead of losing the
    # whole heartbeat.
    param([scriptblock]$Block, $Default = $null, [string]$Name = 'collector')
    try {
        return (& $Block)
    } catch {
        Write-ScLog ("{0} failed: {1}" -f $Name, $_.Exception.Message)
        return $Default
    }
}

function Build-ScHeartbeat {
    param([hashtable]$Config)
    $os = Get-ScOsInfo
    $cpu = Invoke-ScSafe { Get-ScCpuInfo } @{ Model = $null; Cores = $null; MHz = $null; Pct = $null } 'cpu'
    $mem = Invoke-ScSafe { Get-ScMemoryInfo -Os $os } @{ TotalKB = $null; UsedKB = $null; CachedKB = $null; SwapTotalKB = $null; SwapUsedKB = $null } 'memory'
    $cores = 1
    if ($cpu.Cores) { $cores = [int]$cpu.Cores }
    $build = 0
    if ("$($os.Build)" -match '^\d+$') { $build = [int]$os.Build }
    $reboot = Invoke-ScSafe { Get-ScPendingReboot } @{ Required = $false; Reasons = @() } 'pending reboot'
    $public = Get-ScPublicIp -Config $Config

    $windows = [ordered]@{
        version        = (ConvertTo-ScText $os.Version 40)
        build          = (ConvertTo-ScText $os.FullBuild 40)
        displayVersion = (ConvertTo-ScText $os.Display 40)
        edition        = (ConvertTo-ScText $os.Edition 80)
        installType    = (ConvertTo-ScText $os.InstallType 40)
        isServer       = ("$($os.ProductType)" -ne '1')
        domain         = (ConvertTo-ScText $os.Domain 255)
        partOfDomain   = [bool]$os.PartOfDomain
        psVersion      = (ConvertTo-ScText $PSVersionTable.PSVersion 40)
    }
    # Hotfixes and installed software change rarely: sent every 6 hours.
    if ((Get-ScStateAgeSec 'inventory.sent.ts') -ge $script:ScInventorySendSec) {
        $windows.hotfixes = @(Invoke-ScSafe { Get-ScHotfixes } @() 'hotfixes')
        $windows.software = @(Invoke-ScSafe { Get-ScSoftwareInventory } @() 'software')
        $script:ScInventoryIncluded = $true
    }

    $hb = [ordered]@{
        agentVersion     = $AgentVersion
        osFamily         = 'windows'
        hostname         = (ConvertTo-ScText $os.Hostname 255)
        osRelease        = (ConvertTo-ScText $os.OsRelease 255)
        kernel           = (ConvertTo-ScText $os.FullBuild 255)
        uptimeSec        = $os.UptimeSec
        cpuModel         = $cpu.Model
        cpuCores         = $cpu.Cores
        cpuMHz           = $cpu.MHz
        cpuPct           = $cpu.Pct
        ramTotalKB       = $mem.TotalKB
        ramUsedKB        = $mem.UsedKB
        ramCachedKB      = $mem.CachedKB
        swapTotalKB      = $mem.SwapTotalKB
        swapUsedKB       = $mem.SwapUsedKB
        pingLatencyMs    = (Get-ScPingMs)
        connCount        = (Get-ScTcpConnectionCount)
        activeSessions   = @(Invoke-ScSafe { ConvertFrom-ScQuser -Lines (Get-ScQuserRaw) } @() 'sessions')
        filesystems      = @(Invoke-ScSafe { Get-ScFilesystems } @() 'filesystems')
        interfaces       = @(Invoke-ScSafe { Get-ScInterfaces } @() 'interfaces')
        processes        = @(Invoke-ScSafe { Get-ScProcesses -RamTotalKB (ConvertTo-ScLong $mem.TotalKB) -Cores $cores } @() 'processes')
        securityAudit    = (Invoke-ScSafe { Get-ScSecurityAudit -Build $build } $null 'security audit')
        systemdServices  = @(Invoke-ScSafe { Get-ScServices } @() 'services')
        packageUpdates   = (Invoke-ScSafe { Get-ScPackageUpdatesForHeartbeat } $null 'pending updates')
        rebootRequired   = [bool]$reboot.Required
        rebootRequiredPkgs = @($reboot.Reasons)
        primaryIp        = (Invoke-ScSafe { Get-ScPrimaryIp } $null 'primary ip')
        publicIp4        = $public.V4
        publicIp6        = $public.V6
        recentRootLogins = @(Invoke-ScSafe { Get-ScRecentAdminLogons } @() 'admin logons')
        windows          = $windows
    }
    return $hb
}

function Invoke-ScTick {
    $script:ScInventoryIncluded = $false
    Initialize-ScTls
    $config = Read-ScConfig

    $updated = $false
    try {
        $updated = Invoke-ScSelfUpdate -Config $config
    } catch {
        Write-ScLog ("self-update failed: {0}" -f $_.Exception.Message)
    }
    if ($updated) {
        # The next tick (at most a minute away) runs the new version.
        return
    }

    # Watchdog: the worker must always be running.
    $state = Get-ScWorkerTaskState
    if ($null -ne $state -and $state -ne 'Running' -and $state -ne 'Disabled') { Start-ScWorkerTask }

    $hb = Build-ScHeartbeat -Config $config
    $null = Invoke-ScApi -Config $config -Method 'POST' -Path '/api/agent/heartbeat' -Body $hb -TimeoutSec 30
    if ($script:ScInventoryIncluded) { Set-ScStateNow 'inventory.sent.ts' }
}

# --------------------------------------------------------------------------
# Self-update
# --------------------------------------------------------------------------

function Get-ScVerifiedAgentScript {
    # Downloads agent.ps1 from the configured base URL and returns its bytes
    # only when the SHA-256 matches the one the backend publishes and the
    # content is a syntactically valid agent of the announced version.
    param([hashtable]$Config, [string]$ExpectedVersion, [string]$ExpectedSha256)
    if ("$ExpectedSha256" -notmatch '^[0-9a-fA-F]{64}$') { throw 'the backend did not publish a SHA-256 for the agent' }
    $r = Invoke-ScHttp -Method 'GET' -Url ($Config.Base + '/agent/agent.ps1') -TimeoutSec 60
    if ($r.Status -ne 200) { throw ("agent download failed: HTTP {0}" -f $r.Status) }
    if (-not (Test-ScSha256 -Bytes $r.Bytes -Expected $ExpectedSha256)) { throw 'agent download rejected: SHA-256 mismatch' }
    $text = [System.Text.Encoding]::UTF8.GetString($r.Bytes)
    if ((Get-ScVersionFromScript $text) -ne $ExpectedVersion) { throw 'agent download rejected: version does not match' }
    if (-not (Test-ScScriptSyntax $text)) { throw 'agent download rejected: syntax errors' }
    return , $r.Bytes
}

function Invoke-ScSelfUpdate {
    # Returns $true when a new version was installed.
    param([hashtable]$Config, [switch]$Force)
    $r = Invoke-ScHttp -Method 'GET' -Url ($Config.Base + '/agent/version/windows') -TimeoutSec 15
    if ($r.Status -ne 200) { return $false }
    $info = ConvertFrom-Json -InputObject $r.Text
    $remote = "$($info.version)"
    if (-not (Test-ScUpdateNeeded -Current $AgentVersion -Remote $remote)) { return $false }

    # Never replace the script while the worker is in the middle of a task.
    if (-not $Force -and (Get-ScStateAgeSec 'worker.busy') -lt 7200) {
        Write-ScLog "update to $remote postponed: the worker is running a task"
        return $false
    }

    [byte[]]$bytes = Get-ScVerifiedAgentScript -Config $Config -ExpectedVersion $remote -ExpectedSha256 "$($info.sha256)"
    $target = Join-Path $script:ScInstallDir 'agent.ps1'
    $new = "$target.new"
    [System.IO.File]::WriteAllBytes($new, $bytes)
    if (Test-Path -LiteralPath $target) {
        try {
            [System.IO.File]::Replace($new, $target, "$target.bak")
        } catch {
            Copy-Item -LiteralPath $new -Destination $target -Force
            Remove-Item -LiteralPath $new -Force -ErrorAction SilentlyContinue
        }
    } else {
        Move-Item -LiteralPath $new -Destination $target -Force
    }
    Write-ScLog "updated from $AgentVersion to $remote"
    Stop-ScWorkerTask
    Start-ScWorkerTask
    return $true
}

# --------------------------------------------------------------------------
# Worker: tasks and tools
# --------------------------------------------------------------------------

function New-ScTaskLog {
    # Streams output to /tasks/:id/append in chunks of at most 16000
    # characters, at most once every 1.5 seconds (same as the Linux agent).
    param([hashtable]$Config, [string]$TaskId)
    return @{
        Config    = $Config
        TaskId    = $TaskId
        Pending   = (New-Object System.Text.StringBuilder)
        All       = (New-Object System.Text.StringBuilder)
        LastFlush = [datetime]::MinValue
    }
}

function Send-ScTaskLog {
    param([hashtable]$Log, [switch]$Force)
    if ($Log.Pending.Length -eq 0) { return }
    $elapsed = ((Get-Date) - $Log.LastFlush).TotalMilliseconds
    if (-not $Force -and $elapsed -lt $script:ScStreamIntervalMs -and $Log.Pending.Length -lt $script:ScStreamChunk) { return }
    while ($Log.Pending.Length -gt 0) {
        $take = [math]::Min($script:ScStreamChunk, $Log.Pending.Length)
        $chunk = $Log.Pending.ToString(0, $take)
        [void]$Log.Pending.Remove(0, $take)
        try {
            $null = Invoke-ScApi -Config $Log.Config -Method 'POST' -Path ("/api/agent/tasks/{0}/append" -f $Log.TaskId) -Body @{ append = $chunk } -TimeoutSec 15
        } catch {
            # Streaming is best effort; the final result still carries the tail.
            $null = $_
        }
        if (-not $Force) { break }
    }
    $Log.LastFlush = Get-Date
}

function Add-ScTaskLog {
    param([hashtable]$Log, [string]$Text)
    if (-not $Text) { return }
    [void]$Log.Pending.Append($Text)
    if ($Log.All.Length -lt 2000000) { [void]$Log.All.Append($Text) }
    Send-ScTaskLog -Log $Log
}

function Get-ScHeadTail {
    param([string]$Text, [int]$Head = 2000, [int]$Tail = 6000)
    $t = "$Text"
    $h = $t
    if ($h.Length -gt $Head) { $h = $h.Substring(0, $Head) }
    $l = $t
    if ($l.Length -gt $Tail) { $l = $l.Substring($l.Length - $Tail) }
    return @{ Head = $h; Tail = $l }
}

function Get-ScTaskParam {
    param($Params, [string]$Name)
    if ($null -eq $Params) { return $null }
    $prop = $Params.PSObject.Properties[$Name]
    if ($null -eq $prop) { return $null }
    return $prop.Value
}

function Invoke-ScRunShell {
    # Runs a PowerShell script sent by the panel (run_shell). The script is
    # written to a file inside the locked-down data directory, so neither
    # the command nor anything in it shows up in process listings.
    param([hashtable]$Log, $Params, [string]$TaskId)
    $b64 = Get-ScTaskParam $Params 'commandB64'
    if (-not $b64) { return @{ ok = $false; error = 'commandB64 ausente' } }
    try {
        $command = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("$b64"))
    } catch {
        return @{ ok = $false; error = 'commandB64 invalido' }
    }
    $timeout = 300
    $rawTimeout = Get-ScTaskParam $Params 'timeoutSec'
    if ($null -ne $rawTimeout) {
        $parsed = 0
        if ([int]::TryParse("$rawTimeout", [ref]$parsed)) { $timeout = $parsed }
    }
    $timeout = [math]::Min(7200, [math]::Max(1, $timeout))

    $dir = Join-Path (Join-Path $script:ScDataDir 'state') 'tasks'
    if (-not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir -Force) }
    $safeId = ("$TaskId" -replace '[^A-Za-z0-9_-]', '')
    $file = Join-Path $dir ("task-{0}.ps1" -f $safeId)
    # UTF-8 with BOM, so Windows PowerShell 5.1 reads non-ASCII text right.
    [System.IO.File]::WriteAllText($file, $command, (New-Object System.Text.UTF8Encoding($true)))

    Add-ScTaskLog $Log ("[sCenter] timeout: {0}s`n----- output -----`n" -f $timeout)
    $exitCode = 1
    $timedOut = $false
    $proc = $null
    try {
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = Get-ScShellPath
        # Fixed wrapper: the user script path travels in an environment
        # variable, nothing user-controlled is on the command line.
        $wrapper = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); $ProgressPreference = ''SilentlyContinue''; & $env:SCENTER_TASK_SCRIPT; if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $?) { exit 1 }; exit 0'
        $psi.Arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' + $wrapper + '"'
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.RedirectStandardInput = $true
        $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
        $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
        $psi.WorkingDirectory = $dir
        $psi.EnvironmentVariables['SCENTER_TASK_SCRIPT'] = $file
        $proc = [System.Diagnostics.Process]::Start($psi)
        $proc.StandardInput.Close()

        $outBuf = New-Object char[] 4096
        $errBuf = New-Object char[] 4096
        $outTask = $proc.StandardOutput.ReadAsync($outBuf, 0, $outBuf.Length)
        $errTask = $proc.StandardError.ReadAsync($errBuf, 0, $errBuf.Length)
        $deadline = (Get-Date).AddSeconds($timeout)
        while ($null -ne $outTask -or $null -ne $errTask) {
            $progress = $false
            if ($null -ne $outTask -and $outTask.IsCompleted) {
                $n = 0
                try { $n = $outTask.Result } catch { $n = 0 }
                if ($n -gt 0) {
                    Add-ScTaskLog $Log (New-Object string($outBuf, 0, $n))
                    $outTask = $proc.StandardOutput.ReadAsync($outBuf, 0, $outBuf.Length)
                } else {
                    $outTask = $null
                }
                $progress = $true
            }
            if ($null -ne $errTask -and $errTask.IsCompleted) {
                $n = 0
                try { $n = $errTask.Result } catch { $n = 0 }
                if ($n -gt 0) {
                    Add-ScTaskLog $Log (New-Object string($errBuf, 0, $n))
                    $errTask = $proc.StandardError.ReadAsync($errBuf, 0, $errBuf.Length)
                } else {
                    $errTask = $null
                }
                $progress = $true
            }
            if ((Get-Date) -gt $deadline) {
                $timedOut = $true
                Stop-ScProcessTree -Process $proc
                break
            }
            if (-not $progress) {
                Send-ScTaskLog -Log $Log
                Start-Sleep -Milliseconds 100
            }
        }
        if ($timedOut) {
            $exitCode = 124
            Add-ScTaskLog $Log ("`n[sCenter] timeout: command killed after {0}s`n" -f $timeout)
        } else {
            [void]$proc.WaitForExit(5000)
            $exitCode = [int]$proc.ExitCode
        }
    } catch {
        Add-ScTaskLog $Log ("`n[sCenter] failed to run the command: {0}`n" -f $_.Exception.Message)
        $exitCode = 1
    } finally {
        if ($null -ne $proc) { try { $proc.Dispose() } catch { $null = $_ } }
        Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
    }
    Add-ScTaskLog $Log ("`n----- fim -----`nexit code: {0}`n" -f $exitCode)
    Send-ScTaskLog -Log $Log -Force
    return [ordered]@{ ok = ($exitCode -eq 0); exitCode = $exitCode; timeoutSec = $timeout }
}

function Invoke-ScApplyUpdates {
    param([hashtable]$TaskLog, $Params, [switch]$One)
    $only = @()
    $package = $null
    $simulate = $false
    if ($One) {
        # Same contract as the Linux agent: the panel sends { name: "<id>" }.
        $package = "$(Get-ScTaskParam $Params 'name')"
        if (-not $package) { $package = "$(Get-ScTaskParam $Params 'package')" }
        if ($package -notmatch '^(KB\d{4,8}|[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})$') {
            return @{ ok = $false; error = 'pacote invalido' }
        }
        $only = @($package)
        $simulate = ("$(Get-ScTaskParam $Params 'simulate')" -eq 'True')
    }
    # No closure on purpose: the block finds $TaskLog through dynamic scope.
    $sink = { param($line) Add-ScTaskLog $TaskLog ("$line`n") }
    $exitCode = 0
    $summary = $null
    try {
        $summary = Invoke-ScUpdateInstallRaw -Only $only -Simulate:$simulate -Log $sink
        if ($summary.Failed -gt 0) { $exitCode = 1 }
        if ($One -and $summary.Found -eq 0) { $exitCode = 1; Add-ScTaskLog $TaskLog "[sCenter] update not found among the pending ones`n" }
        if ($summary.RebootRequired) { Add-ScTaskLog $TaskLog "[sCenter] a reboot is required to finish the installation (not done automatically)`n" }
    } catch {
        Add-ScTaskLog $TaskLog ("[sCenter] Windows Update failed: {0}`n" -f $_.Exception.Message)
        $exitCode = 1
    }
    Send-ScTaskLog -Log $TaskLog -Force
    if (-not $simulate) {
        # The pending list changed: search again and resend it.
        Write-ScStateText 'updates.force' '1'
    }
    $ht = Get-ScHeadTail $TaskLog.All.ToString()
    $result = [ordered]@{ ok = ($exitCode -eq 0) }
    if ($One) {
        $result.simulated = [bool]$simulate
        $result.manager = 'windows-update'
        $result.package = $package
    } else {
        $result.manager = 'windows-update'
    }
    $result.exitCode = $exitCode
    $result.head = $ht.Head
    $result.tail = $ht.Tail
    if ($null -ne $summary) {
        $result.installed = $summary.Installed
        $result.failed = $summary.Failed
        $result.rebootRequired = [bool]$summary.RebootRequired
    }
    return $result
}

function Invoke-ScRefreshUpdates {
    # Synchronous search (with the same timeout), so the panel gets the
    # fresh list as soon as the task finishes.
    param([hashtable]$Log, [string]$ScriptPath)
    Add-ScTaskLog $Log "[sCenter] searching Windows Update (this can take a few minutes)...`n"
    if ($null -eq $script:ScScan) { Start-ScUpdateScan -ScriptPath $ScriptPath -DataDir $script:ScDataDir }
    $state = 'running'
    while ($state -eq 'running') {
        Start-Sleep -Milliseconds 500
        $state = Update-ScUpdateScan
        Send-ScTaskLog -Log $Log
    }
    $count = 0
    $err = $null
    try {
        $report = ConvertFrom-Json -InputObject (Read-ScStateText 'updates.json')
        $count = @($report.updates).Count
        $err = $report.error
    } catch {
        $err = 'no report'
    }
    Add-ScTaskLog $Log ("[sCenter] {0} pending update(s)`n" -f $count)
    Send-ScTaskLog -Log $Log -Force
    $result = [ordered]@{ ok = (-not $err); manager = 'windows-update'; count = $count }
    if ($err) { $result.error = "$err" }
    return $result
}

function Invoke-ScTool {
    # Dispatch table. Only tools named here can run; the server never
    # supplies code other than the documented run_shell script.
    param([hashtable]$Config, [string]$TaskId, [string]$Tool, $Params, [string]$ScriptPath)
    $log = New-ScTaskLog -Config $Config -TaskId $TaskId
    switch ($Tool) {
        'ping' {
            $os = Get-ScOsInfo
            return [ordered]@{ pong = $true; agentVersion = $AgentVersion; hostname = "$($os.Hostname)" }
        }
        'list_processes' {
            $os = Get-ScOsInfo
            $cpu = Get-ScCpuInfo
            $cores = 1
            if ($cpu.Cores) { $cores = [int]$cpu.Cores }
            return , @(Get-ScProcesses -RamTotalKB (ConvertTo-ScLong $os.RamTotalKB) -Cores $cores)
        }
        'package_updates_refresh' { return (Invoke-ScRefreshUpdates -Log $log -ScriptPath $ScriptPath) }
        'package_apply_updates' { return (Invoke-ScApplyUpdates -TaskLog $log -Params $Params) }
        'package_apply_one' { return (Invoke-ScApplyUpdates -TaskLog $log -Params $Params -One) }
        'security_refresh' {
            Remove-ScState 'security.ts'
            return [ordered]@{ ok = $true; hint = 'audit roda no proximo heartbeat (<=60s)' }
        }
        'run_shell' { return (Invoke-ScRunShell -Log $log -Params $Params -TaskId $TaskId) }
        default { return @{ error = 'tool desconhecida' } }
    }
}

function Invoke-ScWorkerOnce {
    # One long-poll. Returns $true when a task was executed.
    param([hashtable]$Config, [string]$ScriptPath)
    $resp = Invoke-ScApi -Config $Config -Method 'GET' -Path '/api/agent/tasks' -TimeoutSec 40
    if ($null -eq $resp -or $null -eq $resp.task) { return $false }
    $task = $resp.task
    $taskId = "$($task.id)"
    $started = Get-Date
    Set-ScStateNow 'worker.busy'
    $ok = $true
    $errorText = $null
    $output = $null
    try {
        $output = Invoke-ScTool -Config $Config -TaskId $taskId -Tool "$($task.tool)" -Params $task.params -ScriptPath $ScriptPath
    } catch {
        $ok = $false
        $errorText = ConvertTo-ScText $_.Exception.Message 500
        $output = @{ error = $errorText }
    } finally {
        Remove-ScState 'worker.busy'
    }
    $body = [ordered]@{
        ok         = $ok
        output     = $output
        durationMs = [long]((Get-Date) - $started).TotalMilliseconds
    }
    if ($errorText) { $body.error = $errorText }
    $null = Invoke-ScApi -Config $Config -Method 'POST' -Path ("/api/agent/tasks/{0}/complete" -f $taskId) -Body $body -TimeoutSec 30
    return $true
}

function Invoke-ScWorkerLoop {
    param([string]$ScriptPath)
    Initialize-ScTls
    Remove-ScState 'worker.busy'
    Write-ScLog "worker started (agent $AgentVersion)"
    while ($true) {
        try {
            $config = Read-ScConfig
            $state = Update-ScUpdateScan
            if ($state -eq 'idle' -and (Test-ScUpdateScanDue)) {
                Start-ScUpdateScan -ScriptPath $ScriptPath -DataDir $script:ScDataDir
            }
            $null = Invoke-ScWorkerOnce -Config $config -ScriptPath $ScriptPath
        } catch {
            Write-ScLog ("worker: {0}" -f $_.Exception.Message)
            Start-Sleep -Seconds 10
        }
    }
}

# --------------------------------------------------------------------------
# Uninstall
# --------------------------------------------------------------------------

function Invoke-ScUninstall {
    Unregister-ScTasks
    foreach ($dir in @($script:ScDataDir, $script:ScInstallDir)) {
        if ($dir -and (Test-Path -LiteralPath $dir) -and ((Split-Path -Leaf $dir) -eq 'sCenter')) {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Invoke-ScConfigure {
    # Used by the installer. Reads the base URL and the token from standard
    # input (two lines), so the token never appears on a command line, and
    # stores them. Fails when the files do not end up restricted.
    param([System.IO.TextReader]$Reader)
    $base = "$($Reader.ReadLine())".Trim()
    $token = "$($Reader.ReadLine())".Trim()
    Save-ScConfig -BaseUrl $base -Token $token
    $tokenFile = Join-Path $script:ScDataDir 'agent.token'
    if (-not (Test-ScRestrictedAcl -Path $script:ScDataDir)) { throw 'the data directory ACL is not restricted' }
    if (-not (Test-ScRestrictedAcl -Path $tokenFile)) { throw 'the token file ACL is not restricted' }
    $back = Read-ScConfig
    if ($back.Token -cne $token -or $back.Base -cne $base) { throw 'the stored configuration could not be read back' }
}

# --------------------------------------------------------------------------
# Entry point
# --------------------------------------------------------------------------

function Invoke-ScMain {
    param([string]$RunMode, [string]$ScriptPath)
    switch ($RunMode) {
        'tick' {
            try {
                Invoke-ScTick
                return 0
            } catch {
                Write-ScLog ("tick failed: {0}" -f $_.Exception.Message)
                return 1
            }
        }
        'worker' {
            Invoke-ScWorkerLoop -ScriptPath $ScriptPath
            return 0
        }
        'update' {
            try {
                Initialize-ScTls
                $done = Invoke-ScSelfUpdate -Config (Read-ScConfig) -Force
                if ($done) { Write-Output 'sCenter agent updated.' } else { Write-Output "sCenter agent is up to date ($AgentVersion)." }
                return 0
            } catch {
                Write-Output ("Update failed: {0}" -f $_.Exception.Message)
                return 1
            }
        }
        'uninstall' {
            Invoke-ScUninstall
            Write-Output 'sCenter agent removed.'
            return 0
        }
        'configure' {
            try {
                Invoke-ScConfigure -Reader ([System.Console]::In)
                Write-Output 'configured'
                return 0
            } catch {
                Write-Output ("Configuration failed: {0}" -f $_.Exception.Message)
                return 1
            }
        }
        'version' {
            Write-Output $AgentVersion
            return 0
        }
        default {
            Write-Output 'usage: agent.ps1 tick | worker | update | uninstall | version'
            return 2
        }
    }
}

if ($Mode -ne 'lib') {
    exit (Invoke-ScMain -RunMode $Mode -ScriptPath $PSCommandPath)
}
