# macos-system-optimizer

Safety-first macOS diagnostics and cleanup backed by a zero-sudo Python baseline collector (`scripts/diagnose_mac.py`).

## What it inspects

- Hardware thermals, display refresh/scaling, battery wear, and SSD SMART status
- Network latency, DNS resolution, Wi-Fi PHY/SNR, and bufferbloat (`networkQuality`)
- Browser memory footprint and cache size without reading cookies or history
- LaunchAgents, DiagnosticReports crashes, APFS snapshots, and dev caches
- Installed `.app` bundles unused for 6-12+ months with sandbox container cross-checks

## Install

```sh
curl -sSf https://superada.ai/install/macos-system-optimizer | sh
```

Runs read-only first, stops for explicit approval before changing anything, and writes rollback scripts before edits.
