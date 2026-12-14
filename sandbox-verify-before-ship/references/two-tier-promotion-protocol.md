# Two-Tier Production Promotion Protocol

This protocol defines the deterministic mechanical contract between **sandbox E2E verification** and **production promotion** for any repository with a sandbox environment.

## 1. Two-Tier Risk Classification (`<prod-sha>..<candidate-sha>`)

Before automatic promotion is considered, a deterministic classifier inspects the exact commit range `<prod-sha>..<candidate-sha>` using plumbing `git diff-tree -r --root --raw -z --no-renames --no-ext-diff --no-textconv` (with `-c diff.ignoreSubmodules=none -c diff.relative=false`) after proving:

1. Both `prodSha` and `candidateSha` are valid lowercase 40-hex commit SHAs present in the repository.
2. `prodSha !== candidateSha`.
3. `prodSha` is a strict ancestor of `candidateSha` (`git merge-base --is-ancestor`). Non-ancestor, force-pushed, or rewind ranges fail closed as `high_risk`.
4. Any submodule (`160000`) or symlink (`120000`) change fails closed as `high_risk`.
5. If `.project-gate.json` exists, it must parse cleanly and every listed `highRiskScopes` entry must map to known path rules (an unrecognized scope fails closed as `high_risk`).

### Tier 2 (`high_risk` — Owner Approval Required, Always Fail-Closed)
Any changed file (added, modified, deleted, or renamed — both old and new paths via `--no-renames`) matching any of these categories forces `tier: "high_risk"`:

- **Database, schemas, migrations, backfills:** `packages/db/**`, `**/migrations/**`, `**/migration/**`, `**/migrate*`, `**/backfill*`, `**/*.sql`, `**/schema*`, `scripts/tenant/**`, `scripts/consolidation/**`.
- **Auth, tenancy, permissions/RBAC, secrets, private defaults, search permission envelope:** `packages/cookie/**`, `**/auth/**`, `**/rbac/**`, `**/permission*`, `**/tenancy/**`, `**/tenant*`, `**/security*`, `**/secret*`, `**/crypto/**`, `**/oauth*`, `**/session*`, `**/principals/**`, `**/policy/**`, `**/middleware/**`, `**/password-recovery*`, `**/private-default*`, `**/search*` (server-side), `.env*`.
- **Billing, webhooks, notifications, external delivery, integrations:** `**/billing/**`, `**/stripe/**`, `**/payment*`, `**/webhook*`, `**/notification*`, `**/delivery/**`, `**/email/**`, `**/mailer/**`, `**/slack*`, `**/channels/**`, `**/connections/**`, `**/integrations/**`, `**/document-providers/**`, `**/automations/**`, `**/scheduler*`.
- **Deploy, gates, CI, release/proof infrastructure, agent management, Helm boundary, supply chain:** `deploy.sh`, `scripts/**`, `ops/**`, `.github/**`, `.project-gate.json`, `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `tsconfig*.json`, `vitest*.config.*`, `Dockerfile*`, `docker-compose*`, `electron/**`, `packages/protocol/**`, `.npmrc`, `app.config*`, `**/execution-boundary/**`, `**/agent/**`, `**/agents/**`, `**/swarm/**`, `**/mcp/**`, `**/terminal*`, `**/receipt-writer*`, `**/release-info*`, `**/audit/**`, `**/platform/**`, `**/org-settings/**`, `**/config/**`, `packages/server/src/index.ts`, `packages/server/native/**`, `packages/server/skills/**`.

When classified `high_risk`:
- Auto-promotion **MUST exit 78 (fail closed)** even if `AUTO_PROMOTE=1` and the sandbox E2E receipt is valid.
- The operator attaches the sandbox video, screenshots, receipt, and classifier output and requests explicit owner approval.

### Tier 1 (`standard` — Eligible for Code-Only Auto-Promote)
All files in `<prod-sha>..<candidate-sha>` are outside Tier 2 rules (e.g., standard UI views/components/styles/copy, static assets excluding service workers, docs, changelogs, and frontend tests; backend and DB directories like `packages/server/**` and `packages/db/**` default to Tier 2 `high_risk`).

Auto-promotion passes **ONLY** when ALL conditions hold simultaneously:
1. Kill switch is explicitly enabled (`AUTO_PROMOTE=1` or project equivalent; default is OFF / `0`).
2. `candidateSha` and `prodSha` are valid 40-hex SHAs with `prodSha` an ancestor of `candidateSha`.
3. Risk classifier returns `tier === "standard"`.
4. Sandbox E2E receipt validator returns exit `0` for `candidateSha` (exact SHA readback, `verifierId !== authorId`, zero console/uncaught/5xx/failed-API errors, on-disk SHA-256 verified video + screenshots, all flows passing, fresh timestamp, non-prod URL).

## 2. Code-Only Prod Promotion Safeguards

1. **Single-flight lockfile:** Exclusive kernel lock (`fcntl.flock`, exit `75` if contended) held for the full duration of preflight + deploy + post-flip verification/rollback.
2. **Pre-flip disk headroom:** Require `>= 5 GB` free on the target volume (`df -kP`). Fail closed (`78`) if below threshold or unreadable.
3. **Pre-flip DB backup & integrity check:** Run online backup + `PRAGMA quick_check` and assert the output is strictly `ok` before flipping traffic.
4. **Atomic release symlink flip:** Deploy to immutable `releases/<sha>`, atomically swap `current` and `previous`, and restart.
5. **60-second post-flip verification & auto-rollback:**
   - Run read-only checks (version endpoint === `candidateSha`, health, DB `PRAGMA quick_check = ok`, error log check) within a bounded 60s timeout.
   - On any failure or timeout, automatically restore `current` → `previous`, restart, verify the previous release is serving, and exit `70` (rolled-back) or `72` (rollback-failed). Never exit `0` after a rollback.
6. **Strictly read-only post-deploy browser verification:** Never create, edit, or delete production data during post-deploy checks.

## 3. Instant Kill Switch

- Set `AUTO_PROMOTE=0` (or unset the variable) to immediately stop all Tier 1 automatic promotions.
- Explicit owner-approved promotion (`--evidence <owner-approval.json>`) remains available for emergency hotfixes and Tier 2 releases.
