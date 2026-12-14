# goal-runner

Durable supervision loop for long-running tasks (backups, migrations, research sweeps, queues, and builds). Separates bounded workers from an external singleton supervisor (`templates/supervisor.sh`) that tracks `state.json` and only treats a goal as finished when an independent external probe reaches zero remaining work.

## Included templates

- `SKILL.md`: 5-state lifecycle (`READY_NEXT`, `RETRY_TRANSIENT`, `BLOCKED_AUTHORITY`, `EXPLICIT_PAUSE`, `GLOBAL_COMPLETE`) and safety rules
- `templates/goal-spec.md`: pre-flight goal specification template
- `templates/supervisor.sh`: bash supervisor with `flock` / `mkdir` lock fallback, exponential backoff, `PAUSE` file, and hook overrides
- `templates/report.md`: completion and blocker message template

## Install

```sh
curl -sSf https://superada.ai/install/goal-runner | sh
```
