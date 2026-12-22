# Windows agent: manual test checklist

The Windows agent (`agent.ps1`, `install.ps1`, `uninstall.ps1`) was written and
tested on Linux with PowerShell 7 and mocked Windows calls (see
`apps/backend/src/assets/tests/README.md`). Nothing in it has run on a real
Windows machine yet. This checklist is what to run on a Windows Server 2019 or
2022 VM before trusting it in production. Repeat the starred (★) items on
Windows Server 2016 and on one machine that has PowerShell 7 installed.

Use a disposable VM, a test workspace and a test server entry in the panel.
`BASE` below is your panel URL (HTTPS).

## 0. Preparation

- [ ] VM is fully booted, has outbound HTTPS to `BASE`, and its clock is right.
- [ ] `$PSVersionTable.PSVersion` is 5.1.x in "Windows PowerShell".
- [ ] In the panel: create a server, choose **Windows**, copy the command.

## 1. Installer

- [ ] ★ Paste the command in a **non-elevated** PowerShell: it stops with a
      clear message and changes nothing (`C:\Program Files\sCenter` does not
      exist, no task under `\sCenter\` in Task Scheduler).
- [ ] ★ Paste it in an **elevated** Windows PowerShell 5.1: it finishes without
      red errors and never prints the token.
- [ ] `C:\Program Files\sCenter\agent.ps1` exists; `Get-FileHash` (SHA256) of
      it equals the `sha256` returned by `BASE/agent/version/windows`.
- [ ] `C:\ProgramData\sCenter\agent.token` exists and is **not** readable text
      (`Get-Content` shows no `sct_agent_`).
- [ ] `(Get-Acl C:\ProgramData\sCenter\agent.token).Access` lists only
      `NT AUTHORITY\SYSTEM` and `BUILTIN\Administrators`, and
      `AreAccessRulesProtected` is `True`.
- [ ] A standard (non-admin) user cannot read `agent.token` or list
      `C:\ProgramData\sCenter`.
- [ ] Task Scheduler shows `\sCenter\sCenter Agent Tick` (every minute) and
      `\sCenter\sCenter Agent Worker`, both running as SYSTEM with highest
      privileges. Neither action's arguments contain the token.
- [ ] While the tasks run, `Get-CimInstance Win32_Process | Where-Object
      CommandLine -like '*sCenter*' | Select-Object CommandLine` shows no token.
- [ ] Token-less flow: run `irm BASE/agent/install.ps1 | iex` (with the TLS
      line first). It prints a device code and URL; approving it in the panel
      completes the install.
- [ ] Run the installer a second time over an existing install: it replaces the
      files and tasks cleanly (no duplicate tasks).
- [ ] Try a base URL in plain `http://` that is not localhost (edit a saved
      copy of the script): the installer refuses.
- [ ] ★ PowerShell history: check
      `(Get-PSReadLineOption).HistorySavePath`. The pasted one-liner with the
      token is stored there by PSReadLine. Decide whether to clear it and, if
      so, regenerate the token from the panel afterwards.

## 2. First heartbeat and collected data

Within about two minutes the server turns online in the panel. Compare each
value with the machine:

- [ ] ★ OS name and display version (`winver`), build with UBR (for example
      `10.0.20348.2849`), edition, domain or workgroup.
- [ ] Uptime (compare with `(Get-CimInstance Win32_OperatingSystem).LastBootUpTime`).
- [ ] CPU model, core count and CPU % (compare with Task Manager under load).
- [ ] Memory total/used and page file (shown as swap).
- [ ] Disks: every fixed volume with size and used space; `C:` is the main
      disk in the overview card. Removable and network drives are absent.
- [ ] Network interfaces with RX/TX counters that grow between heartbeats.
- [ ] IP addresses (private and public).
- [ ] Top processes: names, PIDs, memory. CPU % is plausible.
- [ ] Services tab: display names present; a stopped automatic service shows
      as not running; stop a harmless service (for example `Spooler`) and
      confirm the next heartbeat reflects it.
- [ ] Sessions: log on through RDP with a second account; it appears in
      "active sessions" with the client address.
- [ ] Administrator logons: an RDP logon by a member of Administrators creates
      one "administrator login" activity (type 10); a console logon creates
      one (type 2). No duplicates on later heartbeats. Service and network
      logons (types 3, 5) create none.
- [ ] Pending reboot: install something that requires a restart (or a
      cumulative update) and confirm the flag and its reasons; after the
      restart the flag clears. Note whether `PendingFileRenameOperations`
      alone raises it too often on your machines.
- [ ] `C:\ProgramData\sCenter\logs\agent.log` has no repeating errors.

## 3. Windows Update

- [ ] ★ Updates tab lists pending updates with KB, title, severity, category
      and size; compare with Settings > Windows Update and with
      `(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher().Search('IsInstalled=0 and IsHidden=0').Updates`.
- [ ] "Refresh list" triggers a new search; the heartbeat is not delayed while
      the search runs (the server stays online; a slow search can take many
      minutes).
- [ ] On a machine that points to WSUS, the list matches what WSUS approves.
- [ ] Apply one update from the panel (`package_apply_one` with a KB): the log
      streams, the update installs, the machine does **not** restart, and
      "reboot required" shows when Windows asks for it.
- [ ] Apply all pending updates: same checks. Confirm behaviour when an update
      needs a licence acceptance (EULA) or fails.
- [ ] An invalid id (not `KB…` or a GUID) is rejected by the panel.

## 4. Inventory

- [ ] Installed updates (hotfixes) match `Get-HotFix`.
- [ ] Programs match "Apps & features" for classic (MSI/EXE) software, both
      64-bit and 32-bit. Store (AppX) apps are not expected.

## 5. Security checks

For each check, compare the panel with the machine, then flip the setting on
the VM and force a re-audit:

- [ ] `win_firewall_profiles`: disable one profile (`Set-NetFirewallProfile`).
- [ ] `win_defender_realtime` / `win_defender_signatures`: with Defender on,
      off, and on a machine with third-party antivirus (expected: unknown).
- [ ] `win_rdp_nla`: RDP off, RDP on with NLA, RDP on without NLA.
- [ ] `win_smb1_disabled`: enable SMBv1 on a test VM.
- [ ] `win_auto_updates`: no policy, `NoAutoUpdate=1`, `AUOptions` 2/3/4.
- [ ] `win_admins_count`: more than 3 members; on a domain controller
      (expected: unknown).
- [ ] `win_guest_disabled`: enable the Guest account.
- [ ] `win_password_policy` / `win_account_lockout`: change the local policy
      (`secpol.msc`); on a domain member, confirm the effective domain policy
      is what gets reported.
- [ ] `win_bitlocker`: machine without the BitLocker feature (unknown), with
      protection off, with protection on.
- [ ] `win_tls_legacy`: enable TLS 1.0 server in SCHANNEL registry keys.
- [ ] Labels show in the panel language; details stay in English.

## 6. Tasks from the panel

- [ ] Terminal: `Get-Service W3SVC`, a command with non-ASCII output
      (accents), a command that writes to stderr, one that exits non-zero,
      and one that exceeds its timeout (it is killed, including child
      processes).
- [ ] The command runs as SYSTEM (`whoami`), in Windows PowerShell 5.1.
- [ ] Output larger than a few megabytes is streamed and truncated as on Linux.
- [ ] Process list tool returns data.
- [ ] Linux-only tools (hardening fixes, cPanel upgrade) are refused by the
      panel for this server.
- [ ] Stop the worker task, queue a command, start the task: the command runs.
      Kill the worker process: Task Scheduler restarts it within a minute.

## 7. Self-update

- [ ] ★ Deploy a backend with a higher `$AgentVersion` in `agent.ps1`. Within
      a few minutes the agent downloads it, the panel shows the new version,
      and both tasks keep running.
- [ ] Tamper test: serve a modified `agent.ps1` whose hash does not match the
      published `sha256` (for example through a test proxy). The agent must
      keep the old file and log the mismatch.
- [ ] A truncated or syntactically broken download is not installed.
- [ ] The updated file keeps its ACL (SYSTEM and Administrators only).

## 8. Vulnerabilities (MSRC)

- [ ] ★ On a VM that is missing the latest cumulative update, the
      Vulnerabilities page lists CVEs with source `msrc`, the installed build,
      the fixed build and the KB. Spot-check three of them against the
      Microsoft Security Update Guide for that exact product.
- [ ] After installing the cumulative update and restarting, the findings
      resolve on the next sync.
- [ ] A fully patched machine shows none.
- [ ] Windows Server 2025 and Windows 11 24H2 (same build 26100, different
      servicing) are not mixed up.
- [ ] A hotpatch-enabled machine (Azure Edition / Server 2025 hotpatch) is not
      reported as vulnerable after a hotpatch month.

## 9. Alerts

- [ ] Fill a secondary volume past the threshold: the disk alert names the
      drive letter.
- [ ] Stop the tick task for more than the offline threshold: the offline
      alert fires, and clears when the task is started again.
- [ ] Reboot-required and pending-security-updates alerts use Windows wording.
- [ ] No load-average or cPanel alert ever fires for this server.

## 10. Robustness

- [ ] ★ Restart the VM: both tasks start on their own and the server comes
      back online without a logon.
- [ ] Block outbound HTTPS for 10 minutes: no crash loop, the log stays small,
      and heartbeats resume afterwards.
- [ ] Tick duration (Task Scheduler history) stays well under a minute on a
      small VM (2 vCPU / 4 GB); two ticks never overlap.
- [ ] Resource use: the worker's idle memory and CPU are acceptable.
- [ ] Machine with a restrictive execution policy set by Group Policy
      (`AllSigned`): record whether the tasks still run. The scripts are not
      signed.
- [ ] Machine with Constrained Language Mode / AppLocker / WDAC: record the
      result.
- [ ] Machine behind an authenticated outbound proxy: record the result.
- [ ] Server Core installation: install and first heartbeat work.
- [ ] Non-English Windows (for example pt-BR): collectors and security checks
      still return data (group names and service names are localized).
- [ ] Antivirus/EDR does not quarantine `agent.ps1` or block the tasks.

## 11. Uninstall

- [ ] ★ Run `irm BASE/agent/uninstall.ps1 | iex` in an elevated PowerShell.
      Both tasks are gone, `C:\Program Files\sCenter` and
      `C:\ProgramData\sCenter` are gone, no agent process remains.
- [ ] Non-elevated: it refuses and changes nothing.
- [ ] Running it twice does not error.
- [ ] The server goes offline in the panel after the threshold.
