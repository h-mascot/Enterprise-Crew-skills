# [<GOAL_ID>] <GLOBAL_COMPLETE | BLOCKED_AUTHORITY>

- **Outcome**: <One plain sentence stating the verified result or why execution parked.>
- **External probe**: `<probe command or check>` -> `<real numbers, e.g. remaining=0, 14.2 GB transferred, 1842 files verified>` at `<UTC timestamp>`
- **Execution**: `<attempts used>/<max attempts>` attempts | elapsed `<duration>` | host `<host>`
- **Artifacts**:
  - State: `<GOAL_DIR>/state.json`
  - Events: `<GOAL_DIR>/events.log`
  - Proof: `<path to remote-du.txt, checksums, or verification receipt>`

<!-- Include the section below ONLY when state is BLOCKED_AUTHORITY -->
## Blocker and Resume Condition

- **Exact blocker**: `<what stopped progress; never include secret values>`
- **Draft-gated / untouched**: `<what was intentionally held back without execution>`
- **Action needed**: `<single concrete approval, credential setup, or command to unblock>`
- **Resume command**: `<exact command to restart or remove PAUSE once cleared>`
