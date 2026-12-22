# Replaces the Windows-only wrappers of agent.ps1 with functions that answer
# from a JSON fixture. Dot-source it AFTER agent.ps1:
#
#   . ../agent.ps1 lib
#   . ./Mocks.ps1
#   Import-ScFixture ./fixtures/windows-server-2022.json
#
# Pure ASCII, like the agent.

$script:ScFixture = $null

function Import-ScFixture {
    param([string]$Path)
    $script:ScFixture = ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText($Path))
}

function ConvertTo-ScFixtureHashtable {
    param($Object)
    $h = @{}
    if ($null -ne $Object) {
        foreach ($p in $Object.PSObject.Properties) { $h[$p.Name] = $p.Value }
    }
    return $h
}

function Get-ScCim {
    param([string]$ClassName, [string]$Filter, [string]$Namespace = 'root\cimv2')
    $prop = $script:ScFixture.cim.PSObject.Properties[$ClassName]
    if ($null -eq $prop) { return @() }
    return @($prop.Value)
}

function Get-ScRegValue {
    param([string]$Path, [string]$Name)
    $prop = $script:ScFixture.registryValues.PSObject.Properties["$Path|$Name"]
    if ($null -eq $prop) { return $null }
    return $prop.Value
}

function Test-ScRegPath {
    param([string]$Path)
    return (@($script:ScFixture.registryPaths) -contains $Path)
}

function Get-ScRegChildren {
    param([string]$Path)
    $prop = $script:ScFixture.registryChildren.PSObject.Properties[$Path]
    if ($null -eq $prop) { return @() }
    return @($prop.Value)
}

function Get-ScQuserRaw { return @($script:ScFixture.quser) }

function Get-ScLogonEventsRaw {
    # The fixture events are moved in time so the newest one happened a
    # minute ago; the gaps between them are kept.
    param([datetime]$Since)
    $rows = @()
    $newest = [datetime]::MinValue
    foreach ($e in @($script:ScFixture.logonEvents)) {
        $row = ConvertTo-ScFixtureHashtable $e
        $at = ConvertTo-ScDate $row['TimeCreated']
        if ($null -eq $at) { continue }
        $row['TimeCreated'] = $at.ToUniversalTime()
        if ($row['TimeCreated'] -gt $newest) { $newest = $row['TimeCreated'] }
        $rows += $row
    }
    $shift = (Get-Date).ToUniversalTime().AddMinutes(-1) - $newest
    $out = @()
    foreach ($row in $rows) {
        $row['TimeCreated'] = $row['TimeCreated'].Add($shift)
        if ($row['TimeCreated'] -gt $Since.ToUniversalTime()) { $out += $row }
    }
    return $out
}

function Get-ScTcpConnectionCount { return [int]$script:ScFixture.tcpConnections }

function Get-ScPingMs { return [double]$script:ScFixture.pingMs }

function Get-ScProcessOwners {
    $map = @{}
    foreach ($p in $script:ScFixture.processOwners.PSObject.Properties) { $map[[int]$p.Name] = "$($p.Value)" }
    return $map
}

function Get-ScFirewallProfilesRaw {
    if ($null -eq $script:ScFixture.firewallProfiles) { return $null }
    return @($script:ScFixture.firewallProfiles | ForEach-Object { @{ Name = "$($_.Name)"; Enabled = [bool]$_.Enabled } })
}

function Get-ScDefenderStatusRaw {
    if ($null -eq $script:ScFixture.defender) { return $null }
    return (ConvertTo-ScFixtureHashtable $script:ScFixture.defender)
}

function Get-ScSmbServerConfigRaw {
    if ($null -eq $script:ScFixture.smbServer) { return $null }
    return (ConvertTo-ScFixtureHashtable $script:ScFixture.smbServer)
}

function Get-ScLocalAdminMembers {
    if ($null -eq $script:ScFixture.localAdmins) { return $null }
    return @($script:ScFixture.localAdmins)
}

function Get-ScSecEditText { return "$($script:ScFixture.secedit)" }

function Invoke-ScUpdateSearchRaw { return @($script:ScFixture.updateSearch) }

# DPAPI does not exist off Windows: a reversible stand-in that still lets the
# tests prove the token is never stored in clear text.
function Invoke-ScDpapi {
    param([byte[]]$Bytes, [switch]$Unprotect)
    $out = New-Object byte[] $Bytes.Length
    for ($i = 0; $i -lt $Bytes.Length; $i++) { $out[$i] = $Bytes[$i] -bxor 0x5A }
    return , $out
}

$script:ScAclCalls = @()
function Set-ScRestrictedAcl {
    param([string]$Path)
    $script:ScAclCalls += $Path
}

function Test-ScRestrictedAcl {
    param([string]$Path)
    return (@($script:ScAclCalls) -contains $Path)
}

function Get-ScWorkerTaskState { return 'Running' }
function Start-ScWorkerTask { $script:ScWorkerStarts = 1 + [int]$script:ScWorkerStarts }
function Stop-ScWorkerTask { $script:ScWorkerStops = 1 + [int]$script:ScWorkerStops }
function Unregister-ScTasks { $script:ScTasksUnregistered = $true }
