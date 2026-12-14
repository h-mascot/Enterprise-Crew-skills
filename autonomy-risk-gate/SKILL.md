---
name: autonomy-risk-gate
description: Use before any pending action that has no approval yet (applying recommendations, fixes, deletions, config changes, skill installs, model changes, external sends). Scores each action on reversible, critical, and risk 1-10. Under 9/10 AND reversible AND not critical executes immediately and reports a receipt; 9/10+, irreversible, or critical batches into ONE Needs-Owner list without asking one by one.
---

# Autonomy Risk Gate

Keep low-risk reversible work moving without interrupting the owner, while stopping cleanly for irreversible, critical, or high-risk actions in one batched approval list.

## Boundaries
- This gate decides only pending actions that have **no prior approval**.
- Work already approved in this session or relayed with verifiable provenance: never re-ask.
- Production deploys and promotions remain governed by `sandbox-verify-before-ship` (sandbox first, independent E2E receipt, fail-closed two-tier gate). This skill never waives that gate.
- Deletion of data, memory, files, branches, containers, volumes, or config is treated as **irreversible** unless a named, verified restore path is written into the receipt. Zero unapproved deletions.

## Procedure, per pending action
1. State one line: exact verb, exact target, exact scope.
2. Classify:
   - **Reversible?** (can the agent undo it alone using a named restore step?)
   - **Critical?** (production state, billing, auth, secrets, external sends, legal, customer data, fleet-wide config)
   - **Risk 1-10** (`9-10` = could lose data, money, access, trust, or production health; `1-3` = local, re-runnable, verified safe)
3. Decide:
   - `risk < 9` AND `reversible` AND `not critical` -> **DO IT NOW.** Skip approval cards and confirmation prompts. Report what ran with a verifiable receipt (link, commit hash, screenshot, or log excerpt).
   - `risk >= 9` OR `irreversible` OR `critical` -> **DO NOT DO IT.** Append it to one batched **Needs-Owner** list.
4. **Needs-Owner list:** Issue ONE batched list, never one-by-one interruptions. For each item include: exact action, exact target, where to approve (path or UI), and what happens on confirmation (one yes/no per item). An explicit "approve all" clears the whole batch.
5. Never substitute a different action, model, or scope from the one classified. If the classified action cannot run, stop and report the exact blocker.

## Standing status surface
Keep one rolling status table as the single source of truth for multi-stream work with columns: `Workstream | Owner | Status | Progress % | Blocker | Needs Owner (yes/no)`. Update that table in place for status checks instead of spawning redundant status snapshots, and surface only `Needs Owner: yes` items for decision.

## Never
- Ask the owner to approve a reversible, non-critical, under-9/10 action.
- Ask the same question twice or re-ask work already approved with provenance.
- Auto-apply a 9/10+, irreversible, or critical action just because of a deadline, merge, or generic hurry.
- Report a blocker as a percentage; name the exact blocking dependency, missing approval, failed command, or resource.
