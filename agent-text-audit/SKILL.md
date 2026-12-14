---
name: agent-text-audit
description: "Use when auditing repo agent-facing prose (AGENTS.md, CLAUDE.md, skills, editor rules, agent-facing spec docs) to replace enforceable rules with code/types/lints/tests and run a blinded 3-condition ablation eval before keeping remaining text. Branch-only: never commit to main, merge, or deploy from a no-prose run; human-facing docs (ops runbooks, human specs, people-READMEs, policy) are out of scope; report before/after scores and what was pruned."
version: 1.0.0
source: https://x.com/poteto/status/2128595523787431957
---

# Agent Text Audit & Ablation

Audit all unstructured agent-facing text in a repository (`AGENTS.md`, `CLAUDE.md`, skills, editor/cursor rules, architecture/spec markdown docs), replace as much of it as possible with executable code, types, lints, and tests, and prove empirically what remaining text actually earns its context window.

Source: Lauren Tan (`@poteto`) — [prompt](https://x.com/poteto/status/2128595523787431957) ([context](https://x.com/poteto/status/2128593148456898836)).

## 0. Operating constraints

Rules for running `agent-text-audit` safely on any repository:

- **Agent-facing prose only.** This audit touches text that agents read. Never prune or shrink **ops runbooks, incident/on-call runbooks, human specs, PRDs, RFCs, README sections written for people, human onboarding docs, or compliance/policy docs**. If a document has a human reader it is out of scope. Section 1 may list such files for completeness but must mark them `protected`.
- **Branch only. Never merge. Never deploy.** All edits land on a branch cut from a clean `main`. Open a PR and stop. Do not merge it, deploy the result, or push to `main`; the maintainer merges.
- **One PR per repo**, titled `no-prose: <repo>`: executable checks first, then deletions, scorecard in the PR body.
- **Report before/after.** Per file touched: bytes before, bytes after. Plus totals, A/B/C medians, probe pass rates, and an explicit list of what was pruned and what was protected.

### When to run the full audit vs inventory-only

Run the **full audit** (sections 1-4, including the 3x3 ablation) only when all of these hold:
1. The repo's check/test suite is green on `main` right now, so new lints, types and tests can be proven to pass and to catch the target violations.
2. You can open a branch and PR without merge or deploy rights, and a maintainer is available to merge.
3. You can run 9 isolated replicates (3 conditions x 3) on clean worktrees that differ only in agent-facing text.

Otherwise run **inventory-only** (section 1) and report the list with byte sizes and dispositions; make no edits.

## 1. Inventory and classify
List every unstructured agent-facing doc, rule, and skill file in the repo along with its exact byte size. Classify every claim into one of three buckets:

- **Restates code or types** -> delete.
- **Mechanically enforceable** -> convert into a linter, compiler check, typed API, or test, then delete the prose.
- **Irreducible judgment call** -> candidate to keep, only if concise.

**Done when:** every agent-facing markdown/rule/skill file in the repo is listed with byte size and every claim has an explicit disposition.

## 2. Prune and enforce
1. Move mechanically enforceable rules into executable checks first (types, lints, tests, repo check script, or CI).
2. Delete the dead and restated prose.
3. Shrink root instructions to only what automated checks cannot catch.
4. Run the repo's check/test suite to confirm the new executable checks pass and catch the target violations.

**Done when:** enforceable rules are backed by passing code/lint/test gates and superseded prose is deleted.

## 3. Run a blinded ablation eval
Before keeping any remaining instructions or skills, prove they improve performance:

1. **Tasks and rubric:** pick 1–2 representative real tasks from the repo with an objective scoring rubric and automated stress/probe tests.
2. **Pre-register the prune rule:** write down the exact keep/drop threshold before running any eval (example: drop the larger text set unless its median score beats the smaller set by at least 2 points).
3. **Isolated replicates:** run **3 fresh, isolated replicates per condition** on clean commits/worktrees that differ **only** in the agent-facing text under test:
   - **A:** full current instructions and skills
   - **B:** domain-only instructions
   - **C:** minimal root instructions only (`0` skills or extra docs)
4. **Transcript leak audit:** inspect every replicate's transcript to verify which files were actually opened/read versus sitting unused in the repo or system prompt.
5. **Blinded grading:** grade **blinded diffs and built artifacts only** — strip branch names, commit SHAs, condition labels, and identifying notes — using a separate judge model plus the automated probe tests.

**Done when:** all 3 conditions × 3 replicates have transcript leak audits, automated probe results, and blinded judge scores.

## 4. Report, delete, and harden
1. Publish the scorecard comparing **A**, **B**, and **C** (medians, per-replicate scores, probe pass rates), which docs/skills were never opened, and where extra text helped or hurt.
2. Delete every doc, rule, or skill that fails the pre-registered prune rule.
   Agent-facing only: protected human-facing documents from section 0 are never deleted by this audit, whatever they score.
3. Convert any recurring failure modes uncovered by the eval into executable tests, types, or lints — not new prose.

**Done when:** losing prose is deleted, recurring failures are encoded as executable checks, and the scorecard is reported.

## Guardrails
- Never add prose rules for failures a lint, type, or test can catch.
- Never run conditions on commits that differ in code, dependencies, or tooling — only the text under test may vary.
- Never skip blinding or transcript leak auditing before applying the prune rule.
- Never commit a no-prose result to `main`, merge its PR, or deploy it; the run ends at an open PR.
- Never delete or shrink a human-facing document (ops runbook, human spec, policy, people-README); agent-facing text is the only target.
- Never report only an after-state; before/after byte counts and the pruned/protected list are part of the deliverable.
