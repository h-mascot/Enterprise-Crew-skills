---
name: goal-runner
description: Use when running any long-running goal (backups, big transfers, migrations, task queues, research sweeps, monitors, or builds) that needs durable supervision, an external completion probe, bounded retries, and quiet state-change reporting.
---

# Goal Runner

A general pattern for supervising any long-running goal from start to verified completion: backups and large transfers, data migrations, task queues, research sweeps, monitors, and multi-step builds.

Workers crash, connections drop, sessions hit context limits, and shell loops silently die. This skill separates doing work from owning lifecycle and reporting so a goal keeps advancing across failures and stops only when an external check proves it is done or a human pauses it.

## 1. Goal Spec First

Before launching any worker or supervisor, write a goal spec using [templates/goal-spec.md](templates/goal-spec.md). Do not start unattended execution until every field is concrete:

- **Goal**: Plain statement of the target end state and explicit non-goals.
- **Owner**: Who owns the supervisor lifecycle and who holds approval authority for gated actions.
- **Completion predicate (external probe)**: An independent command or query that inspects the target state directly and returns remaining work (`0` means done). Never trust a worker's exit code or self-report as completion.
- **Hard invariants**: Conditions that must hold on every attempt (no user data deletion, secret paths excluded, single writer per target, idempotent writes).
- **Proof bar**: Exact artifact, checksum, count, or receipt required after the probe hits zero before declaring done.
- **Budget and stop conditions**: Maximum worker attempts, bounded retry backoff floor/cap, wall-clock or token budget, and the pause marker file path.
- **Approval gates**: Any irreversible, external, destructive, merge, deploy, or credential-requiring action that must stay draft-gated until approved.

## 2. Roles

Keep three roles separate so a failure in one does not break the others:

1. **Worker**: Executes one bounded, resumable chunk of work and logs progress. A worker may die at any time (network drop, OOM, timeout, signal, context limit). A worker never declares global completion and never restarts itself.
2. **Manager / Supervisor**: An external singleton loop (`templates/supervisor.sh`) that owns the lifecycle. It holds the lock, checks the pause marker, waits for any in-flight worker, runs the external completion probe, enforces backoff and attempt caps, relaunches workers while work remains, and writes durable state.
3. **Reporter**: Wakes the human only on meaningful state change (`GLOBAL_COMPLETE`, `BLOCKED_AUTHORITY`, or a direct status request). Quiet healthy runs stay silent and burn zero LLM tokens.

## 3. Lifecycle States

Persist one of five explicit states in `state.json` and append every transition to `events.log`:

| State | Meaning | Supervisor action |
|---|---|---|
| `READY_NEXT` | External probe confirmed work remains and no pause or blocker is active. | Launch one worker chunk (or wait if an in-flight worker already owns the target). |
| `RETRY_TRANSIENT` | Probe, worker, or post-check hit a transient error (SSH drop, timeout, non-zero exit). | Sleep with bounded exponential backoff, then re-probe. |
| `BLOCKED_AUTHORITY` | Max-attempt ceiling hit, missing credentials, or an unapproved gate blocks progress. | Park execution, emit one short blocker report, and exit non-zero. |
| `EXPLICIT_PAUSE` | Pause marker file (`PAUSE`) exists. | Do not launch a worker; exit `0` cleanly. |
| `GLOBAL_COMPLETE` | External probe returned `0` and post-completion proof succeeded. | Record final proof, emit one short completion report, and exit `0`. |

**Core lifecycle rule**: Only `GLOBAL_COMPLETE` or `EXPLICIT_PAUSE` cleanly stops a goal (`BLOCKED_AUTHORITY` parks it for human action). Treat a worker's exit status strictly as **transport evidence**, never as goal outcome. Exit `0` does not mean done if the external probe still shows remaining work; a non-zero exit does not mean give up while retries remain.

## 4. Mechanics

Build every supervisor around seven deterministic primitives (implemented in [templates/supervisor.sh](templates/supervisor.sh)):

- **Singleton lock (`flock`)**: Acquire an exclusive non-blocking lock (`exec 9>"$LOCK_FILE"; flock -n 9`) at startup. If another supervisor already holds the lock, exit `0` immediately. On hosts without `flock` (such as stock macOS), install `flock` or use the script's atomic lock-directory fallback.
- **Durable `state.json` and `events.log`**: Write `state.json` atomically via temp file plus `mv` on every state change so readers never see partial JSON. Append timestamped one-line entries to `events.log`. Route worker output to `worker.log` and probe errors to `err.log`.
- **Pause marker file**: Check `[ -f "$GOAL_DIR/PAUSE" ]` before probing and before launching each worker. `touch "$GOAL_DIR/PAUSE"` stops further relaunches cleanly without editing scripts or killing schedulers.
- **Bounded exponential backoff**: Start at a short floor (default `20s`), reset to the floor after a clean worker pass, and double on each transient failure up to a hard cap (default `600s`).
- **Max-attempt ceiling**: Count worker launches (`MAX_ATTEMPTS`, default `60`). Once the ceiling is reached and the external probe still shows remaining work, transition to `BLOCKED_AUTHORITY` instead of looping forever. Re-probe after the final attempt before escalating so a successful last attempt still reaches `GLOBAL_COMPLETE`.
- **Idempotent, resumable workers**: Choose chunked, resumable transfers and tasks so retries advance rather than restart from zero. Use `rsync -a --partial --timeout=120` instead of `tar | ssh` streams; use checkpointed batch cursors for migrations; use keyed output files for research sweeps; use unique per-item receipts for queues.
- **No double ownership**: Before launching a worker, check whether an in-flight worker already owns the target (via PID file or `pgrep -f` on a specific script path) and wait for it to exit. Never allow two writers to modify the same destination directory, worktree, database table, or state file at the same time.

## 5. Hosting and Compute Placement

Pick the simplest persistent host service for the machine doing the work:

- **macOS (`launchd`)**: Run `supervisor.sh` under a user LaunchAgent with `StandardOutPath`/`StandardErrorPath` and `KeepAlive` or `StartInterval`, guarded by the singleton lock.
- **Linux (`systemd` or detached background)**: Run under `systemd` (`Type=simple`, `Restart=on-failure`) or detached with `setsid nohup /path/to/supervisor.sh >/path/to/supervisor.out 2>&1 </dev/null &` plus `flock`.
- **Scheduled check-ins / crons**: Keep healthy polling runs at zero LLM tokens with a deterministic shell check (`state.json` + `events.log` delta), waking a model only when state flips to `BLOCKED_AUTHORITY` or `GLOBAL_COMPLETE` or when human judgment is needed.
- **Offloading heavy work**: Keep the lightweight supervisor loop on the host owning stability, and delegate heavy coding, build, or analysis chunks to an isolated worker host or non-interactive CLI.

## 6. Verification Before Going Live

Do not trust a new supervisor until you run three short checks (against a staging target or dry-run config):

1. **Forced worker kill**: Kill one running worker on purpose (`kill -TERM <worker_pid>`). Confirm `events.log` records `RETRY_TRANSIENT` followed by `READY_NEXT`, the supervisor launches **exactly one** replacement worker, and no duplicate workers exist.
2. **Pause suppression**: Create the pause marker (`touch "$GOAL_DIR/PAUSE"`). Confirm the supervisor writes `EXPLICIT_PAUSE`, exits cleanly, and suppresses any relaunch until the marker is removed.
3. **Completion probe flip**: Let the external probe reach `0` remaining work. Confirm `post_complete` runs, `state.json` flips to `GLOBAL_COMPLETE`, and the supervisor exits `0` without another worker launch.

## 7. Reporting

Use [templates/report.md](templates/report.md) to send **one short message** when a goal reaches `GLOBAL_COMPLETE` or `BLOCKED_AUTHORITY`:

- Include the real numbers from the external probe and proof artifacts (items or files remaining = `0`, transfer size or row count, attempts used, elapsed time, and artifact paths).
- Never claim done without running the external probe and attaching or citing its output.
- On `BLOCKED_AUTHORITY`, state the exact blocker, confirm what stayed untouched or draft-gated, and give the one concrete decision or command needed to resume.
- Stay silent during normal healthy retries unless the owner asked for a scheduled check-in.

## 8. Safety

- **Approvals stay draft-gated**: External messages, merges, deploys, destructive cleanup, purchases, and permission changes remain drafts until the human approves. Return exit code `2` from a probe or worker to park immediately in `BLOCKED_AUTHORITY`.
- **Never print secrets**: Never echo tokens, API keys, passwords, cookies, or `.env` values into `worker.log`, `err.log`, `state.json`, `events.log`, or chat reports. When checking credentials, report variable names and presence only.
- **Never delete user data**: Workers and post-steps must not delete user source files or unverified destination data. Limit cleanup to explicitly named temporary scratch files after verified completion.
- **Exclude secret folders and files from copies**: Every backup or file-transfer worker must explicitly exclude secret stores and credential files (for example: `.env`, `.env*`, `*.env`, `secrets/`, `*-secrets.json`, `*.pem`, `*.key`, `cookies*`, `store.db*`, private SSH keys, and unapproved browser keychains).

## Example Adapters

The same supervisor loop applies across goal types by swapping `probe_remaining`, `run_worker`, and `post_complete`:

- **Backups and big transfers**: Probe runs `rsync -ani` with secret excludes and counts remaining files; worker runs `rsync -a --partial --timeout=120`; post-check records remote `du -sk` or checksums. (See the commented default example in [templates/supervisor.sh](templates/supervisor.sh).)
- **Data migrations**: Probe queries the target store for unmigrated record count; worker runs one idempotent checkpointed batch; post-check compares source/target counts and sample hashes.
- **Research sweeps and monitors**: Probe counts pending targets missing a non-empty verified output entry in the manifest; worker fetches and writes one keyed chunk; post-check validates schema and completeness.
- **Builds and test sweeps**: Probe checks whether the target artifact and test receipt exist for the current commit SHA; worker runs the incremental build/test step; post-check verifies exit codes and artifact hashes.
- **Coding task queues**: Probe checks your issue tracker or backlog state plus per-item proof receipts; worker executes one bounded coding turn with strict test verification.
