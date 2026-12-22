# Runs every check that does not need Windows: parser, PSScriptAnalyzer
# (when installed) and the Pester tests. Exit code 0 only when all pass.
#
#   pwsh -NoProfile -File Invoke-Checks.ps1 [-ModulePath <dir with Pester and PSScriptAnalyzer>]
param([string]$ModulePath = '')

$ErrorActionPreference = 'Stop'
if ($ModulePath) {
    $env:PSModulePath = $ModulePath + [System.IO.Path]::PathSeparator + $env:PSModulePath
}
$assets = Split-Path -Parent $PSScriptRoot
$scripts = @('agent.ps1', 'install.ps1', 'uninstall.ps1') | ForEach-Object { Join-Path $assets $_ }
$failed = $false

Write-Output '== Parser'
foreach ($file in $scripts) {
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
    $nonAscii = @([System.IO.File]::ReadAllBytes($file) | Where-Object { $_ -gt 127 }).Count
    Write-Output ('{0}: {1} syntax error(s), {2} non-ASCII byte(s)' -f (Split-Path -Leaf $file), @($errors).Count, $nonAscii)
    foreach ($e in @($errors)) { Write-Output ('  line {0}: {1}' -f $e.Extent.StartLineNumber, $e.Message) }
    if (@($errors).Count -gt 0 -or $nonAscii -gt 0) { $failed = $true }
}

Write-Output '== PSScriptAnalyzer'
if (Get-Module -ListAvailable -Name PSScriptAnalyzer) {
    Import-Module PSScriptAnalyzer
    $settings = Join-Path $PSScriptRoot 'PSScriptAnalyzerSettings.psd1'
    foreach ($file in $scripts) {
        $found = @(Invoke-ScriptAnalyzer -Path $file -Settings $settings)
        Write-Output ('{0}: {1} finding(s)' -f (Split-Path -Leaf $file), $found.Count)
        foreach ($f in ($found | Sort-Object Line)) {
            Write-Output ('  {0} {1} line {2}: {3}' -f $f.Severity, $f.RuleName, $f.Line, $f.Message)
        }
        if ($found.Count -gt 0) { $failed = $true }
    }
} else {
    Write-Output 'not installed, skipped'
}

Write-Output '== Pester'
Import-Module Pester -MinimumVersion 5.0
$config = New-PesterConfiguration
$config.Run.Path = $PSScriptRoot
$config.Run.PassThru = $true
$config.Output.Verbosity = 'Normal'
$result = Invoke-Pester -Configuration $config
if ($result.FailedCount -gt 0 -or $result.FailedContainersCount -gt 0) { $failed = $true }

if ($failed) { exit 1 }
exit 0
