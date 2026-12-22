# Windows agent tests

Tests for `agent.ps1`, `install.ps1` and `uninstall.ps1`. They run on Linux,
macOS or Windows with PowerShell 7: every Windows-only call in the agent is a
small wrapper function, and `Mocks.ps1` replaces those wrappers with answers
read from `fixtures/windows-server-2022.json` (a hand-written sample, not a
capture of a real machine).

Requirements: PowerShell 7 and Pester 5. PSScriptAnalyzer is optional.

```
pwsh -NoProfile -Command "Save-Module Pester, PSScriptAnalyzer -Path ~/.cache/scenter-psmodules"
pwsh -NoProfile -File apps/backend/src/assets/tests/Invoke-Checks.ps1 -ModulePath ~/.cache/scenter-psmodules
```

`Invoke-Checks.ps1` runs the PowerShell parser on the three scripts (and
checks they are pure ASCII), PSScriptAnalyzer with
`PSScriptAnalyzerSettings.psd1`, and the Pester tests in `Agent.Tests.ps1`.

`Invoke-MockedTick.ps1` sends one real heartbeat, built from the fixture, to a
running backend:

```
SCENTER_TEST_TOKEN=<agent token of a test server> \
  pwsh -NoProfile -File apps/backend/src/assets/tests/Invoke-MockedTick.ps1 -BaseUrl http://127.0.0.1:4000
```

What these tests cannot cover (real CIM/WMI, DPAPI, ACLs, Scheduled Tasks,
Windows Update) is listed in `docs/windows-agent-test-checklist.md`.
