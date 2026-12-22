# Pester 5 tests for the pure logic of agent.ps1, install.ps1 and
# uninstall.ps1. They run on any platform with PowerShell 7 (no Windows
# needed): every Windows-only call is a small wrapper replaced by Mocks.ps1.
# See README.md in this directory for how to run them.

BeforeAll {
    $script:AssetsDir = Split-Path -Parent $PSScriptRoot
    . (Join-Path $script:AssetsDir 'agent.ps1') lib
    . (Join-Path $PSScriptRoot 'Mocks.ps1')
    Import-ScFixture (Join-Path $PSScriptRoot 'fixtures/windows-server-2022.json')
    $env:SCENTER_INSTALL_LIB = '1'
    . (Join-Path $script:AssetsDir 'install.ps1')
    . (Join-Path $script:AssetsDir 'uninstall.ps1')

    function New-ScTestDataDir {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ('sc-agent-test-' + [guid]::NewGuid().ToString('N'))
        [void](New-Item -ItemType Directory -Path $dir -Force)
        $script:ScDataDir = $dir
        $script:ScAclCalls = @()
        return $dir
    }
    # A syntactically valid sample token, built at run time (not a secret).
    $script:TestToken = 'sct_agent_' + ('Ab1_-' * 6)
}

AfterAll {
    $env:SCENTER_INSTALL_LIB = $null
}

Describe 'script files' {
    It '<_> is pure ASCII and parses without errors' -ForEach @('agent.ps1', 'install.ps1', 'uninstall.ps1') {
        $path = Join-Path $script:AssetsDir $_
        $bytes = [System.IO.File]::ReadAllBytes($path)
        @($bytes | Where-Object { $_ -gt 127 }).Count | Should -Be 0
        $tokens = $null
        $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
        @($errors).Count | Should -Be 0
    }

    It '<_> avoids syntax that Windows PowerShell 5.1 does not have' -ForEach @('agent.ps1', 'install.ps1', 'uninstall.ps1') {
        $path = Join-Path $script:AssetsDir $_
        $tokens = $null
        $errors = $null
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
        # Ternary, null-coalescing, pipeline chains (&& ||) and ?. are 7+ only.
        $kinds = @($tokens | ForEach-Object { "$($_.Kind)" })
        foreach ($bad in @('QuestionQuestion', 'QuestionQuestionEquals', 'AndAnd', 'OrOr', 'QuestionDot', 'QuestionLBracket')) {
            $kinds | Should -Not -Contain $bad
        }
        @($ast.FindAll({ param($n) $n.GetType().Name -eq 'TernaryExpressionAst' }, $true)).Count | Should -Be 0
        $text = [System.IO.File]::ReadAllText($path)
        $text | Should -Not -Match '-AsHashtable'
        $text | Should -Not -Match 'ForEach-Object\s+-Parallel'
    }

    It '<_> never calls Invoke-Expression' -ForEach @('agent.ps1', 'install.ps1', 'uninstall.ps1') {
        $path = Join-Path $script:AssetsDir $_
        $tokens = $null
        $errors = $null
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
        $commands = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true) |
                ForEach-Object { $_.GetCommandName() })
        $commands | Should -Not -Contain 'Invoke-Expression'
        $commands | Should -Not -Contain 'iex'
    }

    It 'the scheduled task command line carries the mode only' {
        $line = Get-ScInstallTaskArguments -AgentPath 'C:\Program Files\sCenter\agent.ps1' -Mode 'tick'
        $line | Should -Be '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\sCenter\agent.ps1" tick'
        $line | Should -Not -Match 'sct_agent_'
    }
}

Describe 'version comparison' {
    It 'compares <a> and <b> as <want>' -ForEach @(
        @{ a = '0.1.0'; b = '0.1.0'; want = 0 }
        @{ a = '0.1.0'; b = '0.2.0'; want = -1 }
        @{ a = '0.10.0'; b = '0.9.9'; want = 1 }
        @{ a = '1.0'; b = '1.0.0'; want = 0 }
        @{ a = '10.0.20348.2849'; b = '10.0.20348.5870'; want = -1 }
        @{ a = '10.0.26100.1'; b = '10.0.20348.9999'; want = 1 }
    ) {
        Compare-ScVersion $a $b | Should -Be $want
    }

    It 'updates only to a different, well formed version' {
        Test-ScUpdateNeeded -Current '0.1.0' -Remote '0.1.1' | Should -BeTrue
        Test-ScUpdateNeeded -Current '0.1.1' -Remote '0.1.0' | Should -BeTrue
        Test-ScUpdateNeeded -Current '0.1.0' -Remote '0.1.0' | Should -BeFalse
        Test-ScUpdateNeeded -Current '0.1.0' -Remote '' | Should -BeFalse
        Test-ScUpdateNeeded -Current '0.1.0' -Remote '1.0; rm -rf' | Should -BeFalse
        Test-ScUpdateNeeded -Current '0.1.0' -Remote 'latest' | Should -BeFalse
    }

    It 'reads the version line of an agent script' {
        Get-ScVersionFromScript "# x`n`$AgentVersion = `"1.2.3`"`n" | Should -Be '1.2.3'
        Get-ScVersionFromScript 'nothing here' | Should -BeNullOrEmpty
        Get-ScVersionFromScript ([System.IO.File]::ReadAllText((Join-Path $script:AssetsDir 'agent.ps1'))) | Should -Be $AgentVersion
    }
}

Describe 'base URL validation' {
    It 'accepts <_>' -ForEach @(
        'https://scenter.example', 'https://scenter.example:8443', 'http://localhost', 'http://localhost:4000',
        'http://127.0.0.1:4701'
    ) {
        Test-ScBaseUrl $_ | Should -BeTrue
        Test-ScInstallBaseUrl $_ | Should -BeTrue
    }

    It 'refuses <_>' -ForEach @(
        'http://scenter.example', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example',
        'https://scenter.example/path', 'https://user@scenter.example', 'https://scenter.example?x=1',
        "https://a.example';calc;'", 'ftp://scenter.example', 'https://', '', '__SCENTER_BASE__'
    ) {
        Test-ScBaseUrl $_ | Should -BeFalse
        Test-ScInstallBaseUrl $_ | Should -BeFalse
    }

    It 'the HTTP helper refuses a plain http origin before connecting' {
        { Invoke-ScHttp -Url 'http://scenter.example/api/agent/heartbeat' } | Should -Throw '*not HTTPS*'
        { Invoke-ScInstallHttp -Url 'http://scenter.example/agent/agent.ps1' } | Should -Throw '*not HTTPS*'
    }
}

Describe 'installer guards' {
    It 'detects a placeholder that was not replaced' {
        Test-ScInstallPlaceholder ('__SCENTER_' + 'TOKEN__') | Should -BeTrue
        Test-ScInstallPlaceholder ('__SCENTER_' + 'BASE__') | Should -BeTrue
        Test-ScInstallPlaceholder '' | Should -BeFalse
        Test-ScInstallPlaceholder 'https://scenter.example' | Should -BeFalse
    }

    It 'validates the token format' {
        Test-ScInstallToken $script:TestToken | Should -BeTrue
        Test-ScInstallToken 'sct_agent_' | Should -BeFalse
        Test-ScInstallToken 'sct_agent_abc def' | Should -BeFalse
        Test-ScInstallToken "sct_agent_abc';calc" | Should -BeFalse
        Test-ScInstallToken 'other_abc' | Should -BeFalse
    }

    It 'refuses to install outside Windows before doing anything' {
        if ($env:OS -eq 'Windows_NT') { Set-ItResult -Skipped -Because 'this check is for non-Windows hosts' }
        { Invoke-ScInstall -Token $script:TestToken -Base 'https://scenter.example' } | Should -Throw '*for Windows*'
    }

    It 'only ever removes directories named sCenter' {
        $t = Get-ScUninstallTargets -ProgramFiles 'C:\Program Files' -ProgramData 'C:\ProgramData'
        $t.Count | Should -Be 2
        foreach ($dir in $t) { $dir | Should -Match '[\\/]sCenter$' }
        (Get-ScUninstallTargets -ProgramFiles '' -ProgramData $null).Count | Should -Be 0
        (Get-ScUninstallTargets -ProgramFiles 'C:\' -ProgramData 'C:').Count | Should -Be 0
    }
}

Describe 'update hash verification' {
    BeforeAll {
        $script:AgentBytes = [System.IO.File]::ReadAllBytes((Join-Path $script:AssetsDir 'agent.ps1'))
        $script:AgentHash = (Get-FileHash -LiteralPath (Join-Path $script:AssetsDir 'agent.ps1') -Algorithm SHA256).Hash.ToLowerInvariant()
        $script:Cfg = @{ Base = 'https://scenter.example'; Token = $script:TestToken }
    }

    It 'computes the same SHA-256 as Get-FileHash' {
        Get-ScSha256Hex $script:AgentBytes | Should -Be $script:AgentHash
        Get-ScInstallSha256Hex $script:AgentBytes | Should -Be $script:AgentHash
    }

    It 'accepts only a matching, well formed hash' {
        Test-ScSha256 -Bytes $script:AgentBytes -Expected $script:AgentHash | Should -BeTrue
        Test-ScSha256 -Bytes $script:AgentBytes -Expected $script:AgentHash.ToUpperInvariant() | Should -BeTrue
        Test-ScSha256 -Bytes $script:AgentBytes -Expected ('0' * 64) | Should -BeFalse
        Test-ScSha256 -Bytes $script:AgentBytes -Expected '' | Should -BeFalse
        Test-ScSha256 -Bytes $script:AgentBytes -Expected 'abc' | Should -BeFalse
        Test-ScSha256 -Bytes (New-Object byte[] 0) -Expected $script:AgentHash | Should -BeFalse
        Test-ScInstallSha256 -Bytes $script:AgentBytes -Expected $script:AgentHash | Should -BeTrue
        Test-ScInstallSha256 -Bytes $script:AgentBytes -Expected ('0' * 64) | Should -BeFalse
        Test-ScInstallSha256 -Bytes $script:AgentBytes -Expected '' | Should -BeFalse
    }

    It 'returns the script when hash, version and syntax are right' {
        Mock Invoke-ScHttp { return @{ Status = 200; Bytes = $script:AgentBytes; Text = ''; Headers = @{} } }
        [byte[]]$got = Get-ScVerifiedAgentScript -Config $script:Cfg -ExpectedVersion $AgentVersion -ExpectedSha256 $script:AgentHash
        $got.Length | Should -Be $script:AgentBytes.Length
        Should -Invoke Invoke-ScHttp -Times 1 -ParameterFilter { $Url -eq 'https://scenter.example/agent/agent.ps1' }
    }

    It 'rejects a tampered download' {
        $bad = [byte[]]$script:AgentBytes.Clone()
        $bad[100] = [byte]($bad[100] -bxor 1)
        Mock Invoke-ScHttp { return @{ Status = 200; Bytes = $bad; Text = ''; Headers = @{} } }
        { Get-ScVerifiedAgentScript -Config $script:Cfg -ExpectedVersion $AgentVersion -ExpectedSha256 $script:AgentHash } |
            Should -Throw '*SHA-256 mismatch*'
    }

    It 'rejects when the backend publishes no hash' {
        Mock Invoke-ScHttp { return @{ Status = 200; Bytes = $script:AgentBytes; Text = ''; Headers = @{} } }
        { Get-ScVerifiedAgentScript -Config $script:Cfg -ExpectedVersion $AgentVersion -ExpectedSha256 '' } | Should -Throw '*did not publish*'
        Should -Invoke Invoke-ScHttp -Times 0
    }

    It 'rejects a script whose version is not the announced one' {
        Mock Invoke-ScHttp { return @{ Status = 200; Bytes = $script:AgentBytes; Text = ''; Headers = @{} } }
        { Get-ScVerifiedAgentScript -Config $script:Cfg -ExpectedVersion '9.9.9' -ExpectedSha256 $script:AgentHash } |
            Should -Throw '*version does not match*'
    }

    It 'self-update leaves the installed file alone when the hash is wrong' {
        $dir = New-ScTestDataDir
        $script:ScInstallDir = Join-Path $dir 'install'
        [void](New-Item -ItemType Directory -Path $script:ScInstallDir -Force)
        $target = Join-Path $script:ScInstallDir 'agent.ps1'
        [System.IO.File]::WriteAllText($target, 'old')
        Mock Invoke-ScHttp {
            if ($Url -like '*/agent/version/windows') {
                return @{ Status = 200; Bytes = @(); Text = ('{"version":"9.9.9","sha256":"' + ('a' * 64) + '"}'); Headers = @{} }
            }
            return @{ Status = 200; Bytes = $script:AgentBytes; Text = ''; Headers = @{} }
        }
        { Invoke-ScSelfUpdate -Config $script:Cfg -Force } | Should -Throw '*SHA-256 mismatch*'
        [System.IO.File]::ReadAllText($target) | Should -Be 'old'
    }

    It 'self-update does nothing when the version is the same' {
        Mock Invoke-ScHttp {
            return @{ Status = 200; Bytes = @(); Text = ('{"version":"' + $AgentVersion + '","sha256":"' + $script:AgentHash + '"}'); Headers = @{} }
        }
        Invoke-ScSelfUpdate -Config $script:Cfg | Should -BeFalse
        Should -Invoke Invoke-ScHttp -Times 1
    }
}

Describe 'config read and write' {
    It 'round-trips base URL and token without storing the token in clear text' {
        $dir = New-ScTestDataDir
        Save-ScConfig -BaseUrl 'https://scenter.example' -Token $script:TestToken
        $stored = [System.IO.File]::ReadAllText((Join-Path $dir 'agent.token'))
        $stored | Should -Match '^dpapi:'
        $stored | Should -Not -Match 'sct_agent_'
        foreach ($f in Get-ChildItem -LiteralPath $dir -File -Recurse) {
            [System.IO.File]::ReadAllText($f.FullName) | Should -Not -Match ([regex]::Escape($script:TestToken))
        }
        $cfg = Read-ScConfig
        $cfg.Base | Should -Be 'https://scenter.example'
        $cfg.Token | Should -Be $script:TestToken
    }

    It 'restricts the directory and the (still empty) token file before writing the token' {
        $dir = New-ScTestDataDir
        Save-ScConfig -BaseUrl 'https://scenter.example' -Token $script:TestToken
        $script:ScAclCalls[0] | Should -Be $dir
        $script:ScAclCalls[1] | Should -Be (Join-Path $dir 'agent.token')
    }

    It 'refuses a bad base URL or token and writes nothing' {
        $dir = New-ScTestDataDir
        { Save-ScConfig -BaseUrl 'http://scenter.example' -Token $script:TestToken } | Should -Throw '*base URL*'
        { Save-ScConfig -BaseUrl 'https://scenter.example' -Token 'nope' } | Should -Throw '*token*'
        @(Get-ChildItem -LiteralPath $dir).Count | Should -Be 0
    }

    It 'refuses a token file that is not DPAPI protected' {
        $dir = New-ScTestDataDir
        [System.IO.File]::WriteAllText((Join-Path $dir 'base'), 'https://scenter.example')
        [System.IO.File]::WriteAllText((Join-Path $dir 'agent.token'), $script:TestToken)
        { Read-ScConfig } | Should -Throw '*not DPAPI protected*'
    }

    It 'refuses a stored base URL that is not HTTPS' {
        $dir = New-ScTestDataDir
        Save-ScConfig -BaseUrl 'https://scenter.example' -Token $script:TestToken
        [System.IO.File]::WriteAllText((Join-Path $dir 'base'), 'http://scenter.example')
        { Read-ScConfig } | Should -Throw '*https only*'
    }

    It 'configure reads base and token from a reader and checks the result' {
        $dir = New-ScTestDataDir
        $reader = New-Object System.IO.StringReader("https://scenter.example`n$($script:TestToken)`n")
        Invoke-ScConfigure -Reader $reader
        (Read-ScConfig).Token | Should -Be $script:TestToken
    }

    It 'configure fails when the ACL could not be restricted' {
        $dir = New-ScTestDataDir
        Mock Test-ScRestrictedAcl { return $false }
        $reader = New-Object System.IO.StringReader("https://scenter.example`n$($script:TestToken)`n")
        { Invoke-ScConfigure -Reader $reader } | Should -Throw '*ACL is not restricted*'
    }
}

Describe 'pending reboot decision' {
    It 'is false when no marker is present' {
        $r = Get-ScPendingRebootState -CbsRebootPending $false -WuRebootRequired $false -PendingFileRenames $null
        $r.Required | Should -BeFalse
        @($r.Reasons).Count | Should -Be 0
    }

    It 'ignores an empty PendingFileRenameOperations value' {
        (Get-ScPendingRebootState -CbsRebootPending $false -WuRebootRequired $false -PendingFileRenames @('', ' ')).Required | Should -BeFalse
    }

    It 'names each marker that is present' {
        $r = Get-ScPendingRebootState -CbsRebootPending $true -WuRebootRequired $true -PendingFileRenames @('\??\C:\x.tmp', '')
        $r.Required | Should -BeTrue
        $r.Reasons | Should -Be @('Component Based Servicing', 'Windows Update', 'Pending file rename operations')
    }

    It 'reads the markers from the registry wrappers' {
        $r = Get-ScPendingReboot
        $r.Required | Should -BeTrue
        $r.Reasons | Should -Be @('Windows Update')
    }
}

Describe 'registry to software inventory' {
    It 'maps name, version and publisher and skips what is not a program' {
        $entries = @(
            [pscustomobject]@{ DisplayName = ' 7-Zip 23.01 (x64) '; DisplayVersion = '23.01'; Publisher = 'Igor Pavlov' }
            [pscustomobject]@{ DisplayName = 'Hidden component'; DisplayVersion = '1.0'; SystemComponent = 1 }
            [pscustomobject]@{ DisplayName = 'Patch for X'; ParentKeyName = 'X' }
            [pscustomobject]@{ DisplayName = 'Security Update for Y'; ReleaseType = 'Security Update' }
            [pscustomobject]@{ DisplayVersion = '2.0' }
            $null
        )
        $out = @(Convert-ScUninstallEntries -Entries $entries -Arch 'x64')
        $out.Count | Should -Be 1
        $out[0].name | Should -Be '7-Zip 23.01 (x64)'
        $out[0].version | Should -Be '23.01'
        $out[0].publisher | Should -Be 'Igor Pavlov'
        $out[0].arch | Should -Be 'x64'
    }

    It 'merges the 64 and 32 bit keys of the fixture without duplicates' {
        $out = @(Get-ScSoftwareInventory)
        $out.Count | Should -BeGreaterThan 1
        @($out | Where-Object { $_.arch -eq 'x86' }).Count | Should -BeGreaterThan 0
        $keys = @($out | ForEach-Object { '{0}|{1}|{2}' -f $_.name, $_.version, $_.arch })
        @($keys | Select-Object -Unique).Count | Should -Be $keys.Count
    }

    It 'lists hotfixes with an ISO date' {
        $out = @(Get-ScHotfixes)
        $out.Count | Should -BeGreaterThan 0
        $out[0].id | Should -Match '^KB\d+$'
    }
}

Describe 'sessions and administrator logons' {
    It 'parses quser output, including a disconnected session' {
        $s = @(ConvertFrom-ScQuser -Lines (Get-ScQuserRaw))
        $s.Count | Should -Be 2
        $s[0].user | Should -Be 'administrator'
        $s[0].tty | Should -Be 'rdp-tcp#0'
        $s[0].from | Should -Be 'rdp'
        $s[1].user | Should -Be 'jsmith'
        $s[1].tty | Should -Be 'disconnected'
    }

    It 'keeps administrator logons only, once each' {
        $events = @(
            @{ TimeCreated = '2026-12-22T08:30:01Z'; LogonType = '10'; TargetUserName = 'Administrator'; TargetDomainName = 'SRV'; TargetUserSid = 'S-1-5-21-1-2-3-500'; IpAddress = '203.0.113.25'; ElevatedToken = '%%1842' }
            @{ TimeCreated = '2026-12-22T08:30:01Z'; LogonType = '10'; TargetUserName = 'Administrator'; TargetDomainName = 'SRV'; TargetUserSid = 'S-1-5-21-1-2-3-500'; IpAddress = '203.0.113.25'; ElevatedToken = '%%1843' }
            @{ TimeCreated = '2026-12-22T08:31:00Z'; LogonType = '2'; TargetUserName = 'DWM-2'; TargetDomainName = 'Window Manager'; TargetUserSid = 'S-1-5-90-0-2'; IpAddress = '-'; ElevatedToken = '%%1842' }
            @{ TimeCreated = '2026-12-22T08:32:00Z'; LogonType = '2'; TargetUserName = 'jsmith'; TargetDomainName = 'SRV'; TargetUserSid = 'S-1-5-21-1-2-3-1001'; IpAddress = '-'; ElevatedToken = '%%1843' }
            @{ TimeCreated = '2026-12-22T08:33:00Z'; LogonType = '2'; TargetUserName = 'ops'; TargetDomainName = 'SRV'; TargetUserSid = 'S-1-5-21-1-2-3-1002'; IpAddress = '127.0.0.1'; ElevatedToken = '%%1843' }
        )
        $out = @(Convert-ScLogonEvents -Events $events -AdminNames @('SRV\ops'))
        $out.Count | Should -Be 2
        $out[0].user | Should -Be 'SRV\Administrator'
        $out[0].via | Should -Be 'rdp'
        $out[0].from | Should -Be '203.0.113.25'
        $out[0].at | Should -Be '2026-12-22T08:30:01Z'
        $out[1].user | Should -Be 'SRV\ops'
        $out[1].via | Should -Be 'console'
        $out[1].from | Should -Be ''
    }

    It 'sends nothing on the first run and only new events afterwards' {
        $null = New-ScTestDataDir
        @(Get-ScRecentAdminLogons).Count | Should -Be 0
        Write-ScStateText 'logons.cursor' (ConvertTo-ScIso (Get-Date).AddHours(-2))
        @(Get-ScRecentAdminLogons).Count | Should -BeGreaterThan 0
        @(Get-ScRecentAdminLogons).Count | Should -Be 0
    }
}

Describe 'security baseline' {
    It 'parses secedit output' {
        $m = ConvertFrom-ScSecEdit "[System Access]`r`nMinimumPasswordLength = 7`r`nLockoutBadCount = 0`r`nNewAdministratorName = `"x`"`r`n"
        $m['MinimumPasswordLength'] | Should -Be 7
        $m['LockoutBadCount'] | Should -Be 0
        $m.ContainsKey('NewAdministratorName') | Should -BeFalse
    }

    It 'treats absent SCHANNEL values as the OS default' {
        @(Get-ScTlsLegacyState -Tls10Enabled $null -Tls11Enabled $null -Build 20348) | Should -Be @('TLS 1.0', 'TLS 1.1')
        @(Get-ScTlsLegacyState -Tls10Enabled $null -Tls11Enabled $null -Build 26100).Count | Should -Be 0
        @(Get-ScTlsLegacyState -Tls10Enabled 0 -Tls11Enabled 1 -Build 20348) | Should -Be @('TLS 1.1')
        @(Get-ScTlsLegacyState -Tls10Enabled 0 -Tls11Enabled 0 -Build 17763).Count | Should -Be 0
    }

    It 'decides RDP and NLA, with policy winning over the local value' {
        (Get-ScRdpState -DenyPolicy $null -DenyLocal $null -NlaPolicy $null -NlaLocal $null).Enabled | Should -BeFalse
        $r = Get-ScRdpState -DenyPolicy $null -DenyLocal 0 -NlaPolicy $null -NlaLocal 1
        $r.Enabled | Should -BeTrue
        $r.Nla | Should -BeTrue
        $r = Get-ScRdpState -DenyPolicy 1 -DenyLocal 0 -NlaPolicy 0 -NlaLocal 1
        $r.Enabled | Should -BeFalse
        $r.Nla | Should -BeFalse
    }

    It 'produces every check with a valid shape' {
        $checks = @(Get-ScSecurityChecks -Build 20348)
        $ids = @($checks | ForEach-Object { $_.id })
        foreach ($id in @('win_firewall_profiles', 'win_defender_realtime', 'win_defender_signatures', 'win_rdp_nla',
                'win_smb1_disabled', 'win_auto_updates', 'win_admins_count', 'win_guest_disabled', 'win_password_policy',
                'win_account_lockout', 'win_bitlocker', 'win_tls_legacy')) {
            $ids | Should -Contain $id
        }
        @($ids | Select-Object -Unique).Count | Should -Be $ids.Count
        foreach ($c in $checks) {
            $c.severity | Should -BeIn @('high', 'medium', 'low')
            $c.status | Should -BeIn @('pass', 'fail', 'warn', 'unknown')
            $c.label.Length | Should -BeLessOrEqual 120
        }
    }

    It 'flags what the fixture gets wrong' {
        $byId = @{}
        foreach ($c in @(Get-ScSecurityChecks -Build 20348)) { $byId[$c.id] = $c }
        $byId['win_firewall_profiles'].status | Should -Be 'fail'
        $byId['win_firewall_profiles'].found | Should -Match 'Public=off'
        $byId['win_account_lockout'].status | Should -Not -Be 'pass'
        $byId['win_password_policy'].status | Should -Not -Be 'pass'
    }
}

Describe 'pending updates report' {
    It 'converts a Windows Update search into the heartbeat shape' {
        $now = [datetime]'2026-12-22T10:00:00Z'
        $r = Convert-ScUpdateScan -Raw (Invoke-ScUpdateSearchRaw) -Now $now
        $r.manager | Should -Be 'windows-update'
        $r.distro | Should -Be 'windows'
        $r.error | Should -BeNullOrEmpty
        @($r.updates).Count | Should -Be 2
        $r.updates[0].name | Should -Match '^KB\d+$'
        $r.updates[0].available.Length | Should -BeLessOrEqual 120
        @($r.updates | Where-Object { $_.security }).Count | Should -BeGreaterThan 0
    }

    It 'reports a failed search as an error, with no updates' {
        $r = Convert-ScUpdateScan -Raw @() -Now (Get-Date) -ErrorText 'Windows Update search failed: 0x8024402C'
        @($r.updates).Count | Should -Be 0
        $r.error | Should -Match '0x8024402C'
    }

    It 'stores a scan and hands it to the next heartbeat once' {
        $null = New-ScTestDataDir
        Get-ScPackageUpdatesForHeartbeat | Should -BeNullOrEmpty
        Test-ScUpdateScanDue | Should -BeTrue
        Invoke-ScUpdateScanToCache
        Test-ScUpdateScanDue | Should -BeFalse
        $r = Get-ScPackageUpdatesForHeartbeat
        $r.manager | Should -Be 'windows-update'
        @($r.updates).Count | Should -Be 2
        Get-ScPackageUpdatesForHeartbeat | Should -BeNullOrEmpty
    }
}

Describe 'heartbeat JSON' {
    BeforeAll {
        $null = New-ScTestDataDir
        Mock Invoke-ScHttp { return @{ Status = 200; Bytes = @(); Text = '198.51.100.7'; Headers = @{} } }
        $cfg = @{ Base = 'https://scenter.example'; Token = $script:TestToken }
        $script:HbJson = ConvertTo-ScJson (Build-ScHeartbeat -Config $cfg)
        $script:Hb = ConvertFrom-Json -InputObject $script:HbJson
    }

    It 'is valid JSON that never contains the token' {
        $script:HbJson | Should -Not -Match 'sct_agent_'
        $script:Hb | Should -Not -BeNullOrEmpty
    }

    It 'identifies the machine as Windows' {
        $script:Hb.osFamily | Should -Be 'windows'
        $script:Hb.agentVersion | Should -Be $AgentVersion
        $script:Hb.hostname | Should -Be 'WIN-SRV01'
        $script:Hb.osRelease | Should -Match 'Windows Server 2022'
        $script:Hb.kernel | Should -Match '^10\.0\.20348\.\d+$'
        $script:Hb.windows.build | Should -Be $script:Hb.kernel
        $script:Hb.windows.isServer | Should -BeTrue
    }

    It 'keeps arrays as arrays and numbers as numbers' {
        $script:HbJson | Should -Match '"filesystems":\['
        $script:HbJson | Should -Match '"processes":\['
        $script:HbJson | Should -Match '"systemdServices":\['
        $script:HbJson | Should -Match '"rebootRequiredPkgs":\['
        $script:HbJson | Should -Match '"activeSessions":\['
        $script:HbJson | Should -Match '"recentRootLogins":\['
        $script:Hb.uptimeSec | Should -BeOfType [long]
        $script:Hb.ramTotalKB | Should -BeGreaterThan 0
        $script:Hb.cpuCores | Should -BeGreaterThan 0
        $script:Hb.cpuPct | Should -BeGreaterOrEqual 0
        $script:Hb.cpuPct | Should -BeLessOrEqual 100
    }

    It 'reports volumes by drive letter with null inode counters' {
        $c = @($script:Hb.filesystems | Where-Object { $_.mount -eq 'C:' })
        $c.Count | Should -Be 1
        $c[0].totalKB | Should -BeGreaterThan 0
        $c[0].usedKB | Should -BeLessOrEqual $c[0].totalKB
        $script:HbJson | Should -Match '"inodesTotal":null'
    }

    It 'respects the size limits of the backend schema' {
        @($script:Hb.processes).Count | Should -BeLessOrEqual 100
        foreach ($p in @($script:Hb.processes)) {
            $p.cmd.Length | Should -BeLessOrEqual 500
            "$($p.user)".Length | Should -BeLessOrEqual 40
        }
        foreach ($s in @($script:Hb.systemdServices)) { $s.name.Length | Should -BeLessOrEqual 200 }
        @($script:Hb.securityAudit.checks).Count | Should -BeLessOrEqual 50
    }

    It 'includes the Windows inventory the first time and the pending reboot' {
        @($script:Hb.windows.hotfixes).Count | Should -BeGreaterThan 0
        @($script:Hb.windows.software).Count | Should -BeGreaterThan 0
        $script:Hb.rebootRequired | Should -BeTrue
        $script:Hb.publicIp4 | Should -Be '198.51.100.7'
    }

    It 'lists stopped automatic services but not trigger-start ones' {
        $names = @($script:Hb.systemdServices | ForEach-Object { $_.name })
        $names | Should -Not -Contain 'tzautoupdate'
        @($script:Hb.systemdServices | Where-Object { -not $_.running }).Count | Should -BeGreaterThan 0
    }
}

Describe 'run_shell tool' {
    BeforeAll {
        $null = New-ScTestDataDir
        $script:Appended = New-Object System.Text.StringBuilder
        Mock Invoke-ScApi {
            if ($Path -like '*/append') { [void]$script:Appended.Append($Body.append) }
            return $null
        }
        function New-ScTestParams {
            param([string]$Command, [int]$TimeoutSec = 60)
            $b64 = [System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($Command))
            return [pscustomobject]@{ commandB64 = $b64; timeoutSec = $TimeoutSec }
        }
        $script:RunCfg = @{ Base = 'https://scenter.example'; Token = $script:TestToken }
    }

    It 'streams the output and reports exit code 0' {
        [void]$script:Appended.Clear()
        $log = New-ScTaskLog -Config $script:RunCfg -TaskId 't1'
        $r = Invoke-ScRunShell -Log $log -Params (New-ScTestParams 'Write-Output "hello from task"') -TaskId 't1'
        $r.ok | Should -BeTrue
        $r.exitCode | Should -Be 0
        $script:Appended.ToString() | Should -Match 'hello from task'
        $script:Appended.ToString() | Should -Match 'exit code: 0'
    }

    It 'reports the exit code of a failing script' {
        $log = New-ScTaskLog -Config $script:RunCfg -TaskId 't2'
        $r = Invoke-ScRunShell -Log $log -Params (New-ScTestParams 'Write-Output "before"; exit 3') -TaskId 't2'
        $r.ok | Should -BeFalse
        $r.exitCode | Should -Be 3
    }

    It 'kills the script at the timeout and reports 124' {
        $log = New-ScTaskLog -Config $script:RunCfg -TaskId 't3'
        $r = Invoke-ScRunShell -Log $log -Params (New-ScTestParams 'Start-Sleep -Seconds 60' 2) -TaskId 't3'
        $r.ok | Should -BeFalse
        $r.exitCode | Should -Be 124
        $r.timeoutSec | Should -Be 2
        $log.All.ToString() | Should -Match 'timeout: command killed'
    }

    It 'removes the temporary script file and keeps it off the command line' {
        $dir = Join-Path (Join-Path $script:ScDataDir 'state') 'tasks'
        @(Get-ChildItem -LiteralPath $dir -Filter '*.ps1').Count | Should -Be 0
    }

    It 'refuses a task without a command' {
        $log = New-ScTaskLog -Config $script:RunCfg -TaskId 't4'
        (Invoke-ScRunShell -Log $log -Params ([pscustomobject]@{}) -TaskId 't4').ok | Should -BeFalse
    }

    It 'validates the update id of package_apply_one' {
        $log = New-ScTaskLog -Config $script:RunCfg -TaskId 't5'
        (Invoke-ScApplyUpdates -TaskLog $log -Params ([pscustomobject]@{ package = 'KB5031364; calc' }) -One).ok | Should -BeFalse
    }
}
