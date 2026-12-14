# superpro

Run a multi-model council from [`0hq/superpro`](https://github.com/0hq/superpro) against local signed-in CLI subscriptions instead of metered API keys.

## What this covers

- Running `--sub --mode council` across Claude, Codex, and Gemini subscription legs
- Dry-running routes before executing and resuming interrupted runs from `run.json`
- Verifying `report.json` recorded `backend: sub` and zero API spend

## Install

Install [`0hq/superpro`](https://github.com/0hq/superpro) first, then place this folder in your agent skills directory.

```sh
curl -sSf https://superada.ai/install/superpro | sh
```
