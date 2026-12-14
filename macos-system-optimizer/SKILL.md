---
name: macos-system-optimizer
description: "Safety-first macOS system diagnosis and optimization skill covering hardware/thermals/SSD, network/bufferbloat/DNS, browsers, input/display/audio responsiveness, startup/launchd agents, storage/caches/unified memory, and installed application usage audits (6-12+ months unused). Always starts in read-only mode, creates backups and rollback scripts, benchmarks before/after, and stops for explicit user approval before modifying anything."
version: 1.1.0
license: MIT
---

# macOS System Optimizer (Safety-First)

Perform a comprehensive diagnosis and optimization of a Mac within safe limits for everyday and power/developer users.

> **Read-only gate:** Always start in **read-only mode**. Produce the baseline benchmark, diagnostic report, and 3-tier recommendations first, then **STOP and wait for explicit user approval** before modifying any file, preference, cache, network setting, or background agent.

## Core Workflow

```text
1. Read-Only Baseline (scripts/diagnose_mac.py --json-out ...)
   → 2. Deep-Dive Targeted Reads (for any anomaly, crash log, broken plist, or sandboxed app container)
   → 3. Diagnostic Report (Baseline table + 7 areas + Startup Keep/Review/Disable + Unused Apps 6-12m+ + 3 risk tiers)
   → 4. STOP & Wait for User Approval (zero mutations or .app deletions until confirmed)
   → 5. Snapshot Backups + Rollback Script / Removal Manifest Receipt (incl. auto-revert guard for network changes)
   → 6. Apply Approved Changes Only
   → 7. Re-Benchmark Under Identical Conditions (scripts/diagnose_mac.py --json-out ...)
   → 8. Final Report with Before/After Delta & Complete Restoration Instructions
```

## Strict macOS Safety Rules

1. **Never weaken macOS security:** Never disable System Integrity Protection (SIP), Gatekeeper (`spctl`), XProtect, FileVault, macOS Application Firewall, Software Update, or TCC privacy permissions.
2. **Never delete personal data, auth state, or unapproved `.app` bundles:** Never delete user documents, browser profiles, `Cookies`, `Login Data`, `Local Storage`, `History`, Keychain items, SSH keys, or active login sessions. Never uninstall or delete any `.app` bundle unasked, preserve user data under `~/Library/*` during app removals unless explicitly approved, and write a JSON removal manifest receipt (path, size, owner, bundle ID, version, Homebrew cask) before removing approved apps.
3. **Never disrupt live sessions unasked:** Never kill, quit, or restart running user apps or crew/agent runtimes (e.g., `Docker`, `Tailscale`, VPN clients, active local dev servers, AI coding tools, `Dia`, `Google Chrome`, `Safari`) unless explicitly approved by the user.
4. **Zero `sudo` during read-only diagnosis:** Baseline diagnostics must run completely unprivileged. If a deeper inspection or fix requires admin/root, document it clearly under `Changes requiring confirmation` or `Manual adjustments` rather than prompting or escalating unasked.
5. **Tailor recommendations to actual Mac hardware:**
   - Check chip family (Apple Silicon M-series P/E cores, Unified Memory, Metal GPU vs Intel), MacBook battery/clamshell thermals vs desktop Mac, external display scaling/refresh rates, and ProMotion (120Hz).
   - Never apply laptop battery-throttling advice blindly to a plugged-in desktop Mac or active headless server.
6. **Backups & rollback scripts before every mutation:**
   - Before applying any approved change, write a timestamped backup directory containing saved `defaults export`, copies of any edited plists, and an executable `rollback.sh`.
7. **Network changes require automatic rollback protection:**
   - Before touching DNS, MTU, Wi-Fi/Ethernet service order, or interface settings, save current `networksetup` state and spawn a detached auto-revert timer (e.g., reverting after 60s unless canceled after confirming both general internet connectivity and Tailscale/SSH stay healthy).
8. **No risky low-level tuning:** Never edit NVRAM `boot-args`, `/System`, sealed OS volumes, or unverified `sysctl` kernel parameters.
9. **Benchmark before and after under identical conditions:** Match power source (AC vs battery), Tailscale/VPN state, and background workload between baseline and post-change runs.
10. **Provide complete restoration instructions:** Include exact one-command rollback steps in the final report.

## Running the Baseline Script

Run the bundled read-only collector first to capture a deterministic, before/after-comparable JSON snapshot:

```bash
python3 /path/to/macos-system-optimizer/scripts/diagnose_mac.py \
  --json-out /path/to/outputs/baseline-$(date -u +%Y%m%dT%H%M%SZ).json
```

All commands executed by `scripts/diagnose_mac.py` are strictly read-only and timeout-bounded. Look for `"notes"` / `"limitations"` in the output JSON (e.g., if `smartctl` is not installed or macOS Wi-Fi privacy redacts SSID in non-elevated shells).

## Seven Diagnostic Areas

### 1. Hardware, Thermals, Display & SSD/SMART
- **Inspect:** Chip, CPU P/E cores, Unified Memory (`sysctl`), `SPHardwareDataType`, displays resolution/scaling/refresh rate (`SPDisplaysDataType`), power source/battery cycle count & condition (`SPPowerDataType`, `pmset -g batt`, `pmset -g custom`), thermal pressure (`pmset -g therm`, `memory_pressure`), NVMe/SSD SMART status (`diskutil info disk0`, `SPNVMeDataType`, optional `smartctl`), `uptime`, and top 15 CPU / RSS processes.
- **Look for:** Thermal throttling (`CPU_Speed_Limit < 100`), non-native HiDPI fractional display scaling inflating `WindowServer` GPU/CPU load, external displays stuck at 30Hz/60Hz instead of 120Hz, missing SSD SMART verification warnings, or runaway CPU hogs.

### 2. Network, Wi-Fi, Ping, DNS & Bufferbloat
- **Inspect:** Primary default route (`route -n get default`), active hardware port (`networksetup -listallnetworkservices`), link details (`ifconfig`), Wi-Fi PHY mode/channel/Tx rate/SNR (`system_profiler SPAirPortDataType`), DNS resolvers (`scutil --dns`), DNS query latency to configured resolver vs `1.1.1.1`/`8.8.8.8`, gateway + `1.1.1.1` ping latency/jitter/loss, `networkQuality -v` (idle vs loaded latency / **Responsiveness RPM** for bufferbloat + DL/UL Mbps), and Tailscale/VPN overlay status (`tailscale status --json`, `scutil --nwi`).
- **Look for:** Slow ISP DNS resolvers (>40ms), severe bufferbloat (RPM < 200 or loaded latency > 150ms vs idle), Wi-Fi falling back to 2.4GHz or low Tx rate when Ethernet/5GHz/6GHz is available, or Tailscale MagicDNS/split-DNS interaction before recommending any DNS change.

### 3. Browsers (Chrome, Dia, Safari, Brave, Arc, Edge, Comet, Firefox)
- **Inspect (strictly metadata + process/cache metrics only):**
  - Process counts, CPU%, and total RSS MB grouped by browser (`Main`, `GPU`, `Renderer/Helper`).
  - Cache sizes under `~/Library/Caches/<Browser>` and profile `Service Worker/CacheStorage` + `Code Cache` directories.
  - Read-only inspection of Chromium-family `Local State` and `<Profile>/Preferences` **only** for `performance_tuning` / `high_efficiency_mode` (Memory Saver), `hardware_acceleration_mode`, `background_mode`, plus `Extensions/*/*/manifest.json` (extension names, IDs, versions).
- **Never touch:** `Cookies`, `Login Data`, `Web Data`, `History`, `Sessions`, or `Local Storage`.
- **Look for:** Multiple full Chromium browsers open simultaneously, bloated `Service Worker/CacheStorage` (>500 MB), disabled Memory Saver, disabled hardware acceleration, or redundant high-overhead extensions.

### 4. Input, Display, Audio & Responsiveness
- **Inspect:** `WindowServer`, `coreaudiod`, `bluetoothd`, `hidd` CPU/RSS/uptime; connected USB & Bluetooth HID peripherals (`SPUSBDataType`, `SPBluetoothDataType`); audio devices & third-party HAL plug-ins (`/Library/Audio/Plug-Ins/HAL`, `SPAudioDataType`); running menu-bar/hotkey/window-tiling/accessibility utilities; and recent (last 14 days) `.ips`, `.diag`, `.spin`, `.gpuRestart` files under `~/Library/Logs/DiagnosticReports` and `/Library/Logs/DiagnosticReports`.
- **Look for:** `WindowServer` sustained CPU spikes, Bluetooth mouse/trackpad polling contention or low battery, unused virtual audio HAL plug-ins triggering `coreaudiod` wakeups, overlay/clipboard/window managers stacking accessibility hooks, or repeated GPU/process crash/spin reports.

### 5. Startup & Background
- **Inspect:**
  - `~/Library/LaunchAgents/*.plist`
  - `/Library/LaunchAgents/*.plist`
  - `/Library/LaunchDaemons/*.plist`
  - `launchctl list` (PID + last exit code)
  - `crontab -l`
  - `sfltool dumpbtm` (Background Task Management summary, when supported)
- **Classify every third-party item strictly into:**
  - **Keep:** Active security, Tailscale/VPN, hardware drivers, intentional dev/infrastructure daemons (`Docker`, `Tailscale`, VPN helpers, etc.).
  - **Review:** Heavy background updaters, cloud sync clients, or helper agents that appear unused or high-memory.
  - **Potentially Disable:** Broken plists whose executable path no longer exists on disk, crash-looping services (repeated non-zero exit codes), or leftover uninstallers/updaters for removed apps.

### 6. Storage & Unified Memory
- **Inspect:** `df -h / /System/Volumes/Data`, local APFS snapshots (`tmutil listlocalsnapshots /`), `memory_pressure`, `vm_stat`, `sysctl vm.swapusage`, targeted `du` of `~/Library/Caches` (top 15), `~/Library/Logs`, `~/Library/Developer` (`DerivedData`, `CoreSimulator`, `Xcode`), `~/.cache`, `~/.npm`, `~/.pnpm-store`, `~/Library/Caches/Homebrew`, `~/.cargo`, `~/Library/Application Support` (top 15), and VM/container disk images (Docker/OrbStack/Colima).
- **Look for:** High swap usage (`used > 4 GB`) or `memory_pressure` non-normal state, stale multi-GB APFS local snapshots, orphaned `Xcode/CoreSimulator/DerivedData`, multi-GB package manager caches (`Homebrew`, `npm`, `pnpm`, `uv`, `pip`, `cargo`), or oversized logs/caches.
- **Safety:** Never run recursive `du` on `~/Library/CloudStorage` or `~/Library/Mobile Documents`, so FileProvider/iCloud placeholders are never stalled or hydrated.

### 7. Installed Applications Usage Audit (6–12+ Months)
- **Inspect:** Top-level items in `/Applications` and `~/Applications` via `scripts/diagnose_mac.py` (`installed_apps`), cross-referenced with `mdls -name kMDItemLastUsedDate`, non-sandboxed `~/Library/{Preferences,Application Support,Caches,HTTPStorages,Saved Application State,Logs}`, sandboxed `~/Library/{Containers,Group Containers}`, `brew list --cask` (plus Caskroom `INSTALL_RECEIPT.json`), `systemextensionsctl list`, and `System Settings → General → Storage`.
- **Mandatory sandboxed container cross-check:** Spotlight `kMDItemLastUsedDate` is frequently `(null)` for installed bundles, and background auto-updaters can touch `.app` mtimes even when an app is never launched. Always check `~/Library/Containers` and `~/Library/Group Containers` timestamps before classifying sandboxed apps (`Docker`, `UTM`, `WhatsApp`, `Microsoft Office`, App Store apps) as unused. Never run recursive `du` on `~/Library/CloudStorage` or `~/Library/Mobile Documents`.
- **Pre-removal checks:** Check `brew list --cask` (prefer `brew uninstall --cask` without `--zap`; note Homebrew `delete:` uninstall stanzas may require `sudo`) and `systemextensionsctl list` (warn before removing any app owning an active network or endpoint-security system extension). Note `root`-owned bundles separately (`needs_admin_to_remove`).
- **Classify every candidate into:**
  - **High-Confidence Safe Removals:** `12+ months` or `6–12 months` unused apps with no active containers/daemons/system extensions (e.g., retired utilities, broken stubs, unused updaters).
  - **Verify Before Removing:** Large `6–12 months` apps, creative/dev tools, or sandboxed suites where project files, licenses, bottles, or active extensions may still be wanted.
  - **Keep:** Running apps, `< 3 months` active container activity, or user-confirmed essentials.
  - **Never delete unasked:** Always present suggestions in the report, keep `~/Library/*` data unless explicitly approved, and record a JSON removal manifest receipt before executing approved removals.

## Required Diagnostic Report Format

Every initial run must end with:

1. **Baseline Benchmark Table** (OS/chip/RAM, swap & memory pressure, SSD free/SMART, Wi-Fi/interface, ping, DNS latency, `networkQuality` DL/UL + RPM, total browser RSS, total LaunchAgents/crash-looping count, `installed_apps_unused_6m_plus` count & GB).
2. **Findings Across All 7 Areas** (facts directly observed on the host, with exact paths and numbers).
3. **Startup & Background Classification Table** (`Keep` / `Review` / `Potentially Disable`).
4. **Unused Installed Apps (`6–12+ Months`) Table** (`12+ months`, `6–12 months`, and `3–6 months >= 100 MB` watchlist, separated into **High-Confidence Safe Removals**, **Verify Before Removing**, and **Keep** with sandbox container verification notes).
5. **3-Tier Recommendations:**
   - **Low-risk changes** (safe, reversible cache/updater/browser-setting cleanups or broken orphan plist unloads with exact commands & expected savings).
   - **Changes requiring confirmation** (DNS changes with auto-rollback, disabling/removing larger caches/snapshots/active agents, approved unused app/cask uninstalls, Homebrew/Xcode/Simulator prunes, display/power tweaks).
   - **Manual adjustments** (hardware/router/cable/QoS, GUI System Settings / TCC / Login Items UI changes, browser tab/profile hygiene, firmware/macOS updates).
6. **STOP Gate:** Explicitly ask which approved changes or app removals (if any) to apply, and wait before mutating anything.
