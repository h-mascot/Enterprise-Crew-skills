---
name: sandbox-verify-before-ship
description: "Project-agnostic release gate: full merge-to-main, exact-SHA sandbox deploy, independent browser E2E (video, screenshots, zero console/5xx/network errors, validated receipt), deterministic two-tier risk gate (standard auto-promote vs high_risk owner-approval fail-closed), and code-only prod promotion with 60s auto-rollback and read-only post-deploy checks. Load before any prod deploy or release."
---

# Sandbox Verify Before Ship

Reusable release pipeline and mechanical gates for **any project with a sandbox environment**. No change is reported as done or promoted to production until the exact merged `main` commit SHA is running in sandbox, verified end-to-end in a real browser by an **independent verifier agent** (never the author) with zero runtime errors, and checked mechanically.

## Scope: Universal, No Waivers

- **Every change, every repo, every agent.** If a project has a sandbox environment, production promotion passes through sandbox first.
- **Merge approval is not prod approval.** Approving a PR merge into `main` authorizes only the merge, never a production deploy.
- **Verbal or chat approval does not skip sandbox.** A human "push it to prod" clears the Tier 2 owner sign-off in Stage 4 only after a valid sandbox E2E receipt exists for that exact `CANDIDATE_SHA`.
- **If the gate was skipped** (something reached prod without a sandbox receipt for its SHA): report the gap immediately, do not mark the change verified, run Stage 5 read-only checks against live prod, and run a sandbox pass for that SHA.

---

## End-to-End Pipeline (5 Stages)

### Stage 1 — Merge Bar (`main`)
1. Run the repository's required local checks on the PR head until `PASS` with a clean working tree.
2. Complete a fresh, independent code review of `base..head` with zero unresolved blockers (use heightened review scrutiny for auth, tenancy, DB, webhooks, secrets, and release/proof infrastructure).
3. Merge via PR into `main` (avoid unreviewed direct pushes to `main`) and record the exact 40-hex commit SHA (`CANDIDATE_SHA`).

### Stage 2 — Deploy Exact `main` SHA to Sandbox
1. Deploy `CANDIDATE_SHA` to sandbox immediately after merge (use an immutable per-SHA release directory rather than overwriting a live target in place).
2. Read back the live sandbox version endpoint (e.g., `GET /api/version`) and confirm `gitSha === CANDIDATE_SHA` before starting browser verification.
3. Never claim a build is on sandbox until the version readback matches the exact 40-hex SHA.

### Stage 3 — Independent Agent Browser E2E
Launch a **fresh verifier agent** whose `verifierId` differs from the author (`verifierId !== authorId`):

1. **Non-prod test account only:** Sign in using a disposable or documented sandbox test account. Never use customer credentials or touch production.
2. **Drive real user flows:** Exercise every primary user path changed in the PR plus edge cases, affected themes, and responsive mobile viewports when layout changed.
3. **Capture required proof artifacts:**
   - **Screen video** (under 2 minutes) of the working flows on sandbox (for example via Playwright `recordVideo` or browser screen recording).
   - **Per-flow screenshots** — at least one non-empty screenshot per verified flow.
4. **Enforce hard zero-error telemetry:**
   - `0` JavaScript console errors (`consoleErrors === 0`)
   - `0` uncaught page exceptions (`uncaughtPageErrors === 0`)
   - `0` HTTP `5xx` responses (`http5xx === 0`)
   - `0` failed API requests (`failedApiRequests === 0`)
5. **Write & mechanically validate the E2E receipt:**
   - Write a receipt matching [`references/sandbox-e2e-receipt.schema.json`](references/sandbox-e2e-receipt.schema.json) with SHA-256 digests of the video and all screenshots, exact `candidateSha` and `sandbox.observedSha`, distinct `actors.authorId` / `actors.verifierId` / `actors.verifierRunId`, zero-error telemetry, and all flows `"pass"`.
   - Validate mechanically using the bundled Node 20+ validator:
     ```bash
     node "<skill-dir>/scripts/validate-sandbox-e2e-receipt.mjs" \
       --receipt <path/to/receipt.json> \
       --expected-sha <40-hex-candidate-sha> \
       --prod-url <https://prod.example.com>
     ```
   - **Fail path:** Any failed flow, console/5xx/network error, missing video/screenshot, or validator failure means **not done**. Fix on a new branch, redeploy, and re-verify in a fresh run.

### Stage 4 — Deterministic Two-Tier Risk Gate (`<prod-sha>..<candidate-sha>`)
Classify the commit range between live production (`PROD_SHA`) and `CANDIDATE_SHA` using the fail-closed diff classifier:

```bash
node "<skill-dir>/scripts/classify-release-risk.mjs" \
  --repo <repo-path> \
  --from <40-hex-prod-sha> \
  --to <40-hex-candidate-sha> \
  --require-standard
```

| Tier | Classification | Examples | Promotion Policy |
|---|---|---|---|
| **Tier 1** | `standard` | UI/frontend views, styling, copy, non-sensitive feature/bugfix routes, docs, tests | Eligible for automatic **code-only** prod promotion once Stages 1-3 + receipt validation pass **and** kill switch is explicitly enabled (`AUTO_PROMOTE=1` / project equivalent). |
| **Tier 2** | `high_risk` | DB/schema/migrations/backfills, auth/RBAC/tenancy/permissions/secrets, billing/webhooks/notifications/external delivery, deploy/gate/CI/release/package configs, or any ambiguous/non-ancestor/unreadable git range | **MUST fail closed (exit 78)** and pause for **explicit owner approval** with the sandbox video, screenshots, receipt, and diff summary attached. |

See [`references/two-tier-promotion-protocol.md`](references/two-tier-promotion-protocol.md) for the full rule catalog and `.project-gate.json` integration.

### Stage 5 — Code-Only Prod Promotion, 60s Auto-Rollback & Read-Only Post-Deploy Verify
Production promotion is **code-only** (no ad-hoc schema mutations or prod data writes) and enforces:

1. **One-flag kill switch:** Auto-promotion defaults to **OFF** (`AUTO_PROMOTE=0` / unset). Setting `=0` disables Tier 1 automatic promotions while preserving explicit owner-approved promotions.
2. **Single-flight deploy lock:** Acquire an exclusive kernel lockfile (e.g., `fcntl.flock`) before touching prod so two promotions never race.
3. **Pre-flip safety checks (fail-closed):**
   - Sufficient remote disk headroom (e.g. `>= 5 GB` free on the target volume).
   - Online DB backup + integrity check (for SQLite, `PRAGMA quick_check` returns exact `ok`).
   - Exact-SHA immutable target directory (never overwrite a live release in place).
4. **Atomic release symlink flip + restart:** Flip `current` -> `releases/<sha>` (saving `previous`), restart the service, and confirm loopback `/api/version` reports `CANDIDATE_SHA`.
5. **Bounded 60s post-flip verification + automatic rollback:**
   - Within 60 seconds, verify live health, `/api/version` exact SHA, DB integrity, and error logs.
   - On **any** verification failure or timeout, automatically roll back `current` -> `previous`, restart, confirm the previous SHA is serving, and exit non-zero (`70` rolled-back / `72` rollback-failed).
6. **Strictly read-only post-deploy browser verify:** Open live production read-only, confirm `/api/version === CANDIDATE_SHA`, check key routes render real data with zero console/5xx errors, and **never create, edit, or delete production data**.

---

## Bundled Portable Tools (Zero Dependencies, Node 20+)

- `scripts/classify-release-risk.mjs` — Deterministic fail-closed `<from>..<to>` Tier 1 / Tier 2 classifier (reads `.project-gate.json` `highRiskScopes` when present).
- `scripts/validate-sandbox-e2e-receipt.mjs` — Validates receipt schema, SHA anchoring, sandbox version readback, `verifierId !== authorId`, zero-error telemetry, on-disk SHA-256 of video + screenshots (symlink/traversal-safe), flow checklist, and optional HMAC-SHA256 signature (`--sign` supported).
- `references/sandbox-e2e-receipt.schema.json` — Formal JSON Schema for `sandbox-e2e-receipt/v1` (and `ec.sandbox-e2e-receipt/v1`).
- `references/two-tier-promotion-protocol.md` — Detailed contract for Tier 1/Tier 2 rules, rollback, and kill switch.

---

## Hard Don'ts
- Never let the authoring agent self-verify its own sandbox E2E run (`verifierId === authorId` fails closed).
- Never accept a receipt with non-zero console errors, uncaught exceptions, HTTP 5xx, or failed API calls.
- Never auto-promote a `high_risk` diff — fail closed and pause for owner approval with video + screenshot proof.
- Never create, edit, or delete production data during post-deploy verification.
- Never promote to prod on the strength of a merge, verbal go, or deadline alone without a verified sandbox receipt for the exact SHA.
- Never report a prod change as done or verified when its SHA lacks a sandbox receipt; report the skip instead.
