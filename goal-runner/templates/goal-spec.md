# Goal Spec: <GOAL_NAME>

- **Goal ID**: `<slug-YYYYMMDD>`
- **Owner**: `<person or agent owning lifecycle>`
- **Approver**: `<human who clears approval gates>`
- **Host / Runtime**: `<macOS launchd | Linux systemd | setsid+nohup+flock>`
- **Goal Dir**: `<absolute path for state.json, events.log, logs, PAUSE>`

## 1. Goal

Plain description of the target end state:
- End state: `<what is true when this goal is complete>`
- Non-goals: `<what this goal must NOT touch or decide>`

## 2. Completion Predicate (External Probe)

Completion is decided only by this external check, never by a worker's exit code or self-report:

- **Probe command**: `<exact command returning 0 remaining units when complete>`
- **Pass condition**: `<e.g. rsync -ani remaining file count == 0; unmigrated rows == 0; all approved items verified>`
- **Post-completion check**: `<exact proof step run after probe == 0, e.g. remote du -sk, checksum manifest, schema check>`

## 3. Hard Invariants

- Do not delete user data.
- Exclude secret folders and files from copies: `<e.g. .env*, *.env, secrets/, *-secrets.json, chrome-cookie*, gateway.json, store.db*>`.
- Never print secrets to logs, `state.json`, `events.log`, or reports.
- Single writer on target: `<target path, database, branch, or resource>`.
- Idempotent writes: `<how rerunning the worker avoids corruption or duplicate side effects>`.

## 4. Proof Bar

Required evidence before sending `GLOBAL_COMPLETE`:
- `<path to probe output / remote-du.txt / checksums / receipt>`
- `<real numbers to include in final report: counts, sizes, elapsed time, attempts>`

## 5. Worker Contract

- **Worker command**: `<resumable, idempotent chunk command, e.g. rsync -a --partial --timeout=120 ...>`
- **Chunk unit**: `<files / batch of N rows / one queue item / one target URL>`
- **In-flight detection pattern**: `<pgrep -f pattern or PID file to prevent double ownership>`
- **Heavy-work offload (if any)**: `<none | remote worker host via SSH or agent CLI>`

## 6. Budget and Stop Conditions

- **Max worker attempts**: `<e.g. 60>` (escalates to `BLOCKED_AUTHORITY` if probe is still > 0)
- **Backoff bounds**: min `<20s>`, max `<600s>` (exponential, resets on clean worker exit)
- **Wall-clock / token ceiling**: `<e.g. 6 hours / zero LLM tokens on quiet runs>`
- **Pause marker**: `<GOAL_DIR>/PAUSE` (`touch` to pause cleanly, `rm` to allow resume)

## 7. Approval Gates (Draft-Gated)

Actions that must never run automatically and must park in `BLOCKED_AUTHORITY`:
- `<e.g. destructive cleanup, merge/deploy, external message send, credential provisioning>`

## 8. Reporting

- **Recipient / channel**: `<where to send the single state-change message>`
- **Trigger**: Only on `GLOBAL_COMPLETE` or `BLOCKED_AUTHORITY` (plus explicit operator check-ins).
- **Routine check-in (optional)**: `<script-only delta check; zero LLM tokens on quiet runs>`

## 9. Pre-flight Verification

- [ ] Forced worker kill tested: supervisor launched exactly one replacement worker, no duplicates.
- [ ] Pause marker tested: `touch PAUSE` wrote `EXPLICIT_PAUSE` and suppressed relaunch.
- [ ] Completion probe tested: probe hitting `0` ran post-check and flipped `state.json` to `GLOBAL_COMPLETE`.
