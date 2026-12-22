# Runs one real agent tick against a real backend, with every Windows
# collector answering from the recorded fixture. Proves, without Windows,
# that the heartbeat the agent builds is accepted by the backend.
#
#   $env:SCENTER_TEST_TOKEN = '<agent token of a test server>'
#   pwsh -NoProfile -File Invoke-MockedTick.ps1 -BaseUrl http://127.0.0.1:4711
#
# The token comes from the environment, never from the command line.
param(
    [Parameter(Mandatory = $true)][string]$BaseUrl,
    [string]$Fixture = ''
)

$ErrorActionPreference = 'Stop'
$assets = Split-Path -Parent $PSScriptRoot
. (Join-Path $assets 'agent.ps1') lib
. (Join-Path $PSScriptRoot 'Mocks.ps1')
if (-not $Fixture) { $Fixture = Join-Path $PSScriptRoot 'fixtures/windows-server-2022.json' }
Import-ScFixture $Fixture

$token = "$env:SCENTER_TEST_TOKEN"
if (-not $token) { throw 'set SCENTER_TEST_TOKEN' }

$dir = Join-Path ([System.IO.Path]::GetTempPath()) ('sc-agent-tick-' + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $dir -Force)
$script:ScDataDir = $dir
$script:ScInstallDir = Join-Path $dir 'install'
try {
    Save-ScConfig -BaseUrl $BaseUrl -Token $token
    # A stored search result and an old logon cursor, so this single tick
    # also carries pending updates and administrator logons.
    Invoke-ScUpdateScanToCache
    Write-ScStateText 'logons.cursor' (ConvertTo-ScIso (Get-Date).AddHours(-2))
    # The real self-update check runs too (GET /agent/version/windows).
    Invoke-ScTick
    Write-Output 'tick: heartbeat accepted'
    $log = Join-Path (Join-Path $dir 'logs') 'agent.log'
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log | ForEach-Object { Write-Output "log: $_" } }
} finally {
    Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
}
