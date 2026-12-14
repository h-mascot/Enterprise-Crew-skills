---
name: ui-hillclimb
description: "Canonical reusable UI hill-climbing loop to meet 2026 design standards: multi-viewport light/dark live screenshots against an isolated candidate server, 3-family independent read-only visual design judges, frozen visual/a11y/build harness, keep-or-revert decision-log.tsv, and zero dead controls."
---

# UI Hill-Climb (2026 Design Standards)

Iterative, hypothesis-driven UI quality loop combining live multi-viewport visual evidence, independent 3-family design judging, frozen mechanical gates, and strict keep-or-revert discipline until the interface reaches 2026 production craft.

Bundled components:
- [`references/judge-prompt.md`](./references/judge-prompt.md) — `BRIEF.md` template, verbatim 3-family read-only judge prompt, and coordinator synthesis table.
- [`references/rubric-2026.md`](./references/rubric-2026.md) — 10-dimension 0–10 rubric, anti-inflation anchors, and P0 hard-cap rules.
- [`templates/decision-log.tsv`](./templates/decision-log.tsv) — append-only keep-or-revert experiment log header.

---

## Foundations & Related Skills

This skill combines six core practices into one self-contained workflow:

1. **Multi-family read-only judge panel**: fresh Gemini, Claude, and GPT design judges per round outputting `new (prev)` / 10 scorecards, screenshot-cited defects, benchmark originality checks, and concrete CSS/DOM fixes.
2. **Isolated candidate workspace proof**: isolated loopback preview build and data directory, real domain data (zero fake waveforms or placeholder copy), desktop + tablet + narrow-mobile (`320px`-`390px`) + dark-mode captures, zero fixed-bar overlap, and full repo checks.
3. **Strict hill-climbing loop**: frozen measurement harness, gitignored `decision-log.tsv`, one falsifiable hypothesis per commit, full reverts on regression, and category pivots to break plateaus.
4. **Composable design evaluation** (pairs well with [`design-eval-loop`](https://superada.ai/skills/design-eval-loop/)): complete view/drawer/modal inventory, P0 zero dead-control gates, and no courtesy `10/10` scores.
5. **UX heuristic grounding**: cognitive load, Selective Attention, Von Restorff, Hick's/Fitts's/Jakob's/Tesler's Laws, Occam's Razor, Doherty Threshold, Peak-End Rule, and the Aesthetic-Usability warning.
6. **2026 UI craft & clean copy** (pairs well with [`unslop`](https://superada.ai/skills/unslop/)): editorial typography, warm/cool surface discipline, crisp interactive states, and plain product prose inside the project's existing stack.

---

## When to Use & When to Skip

- **Use** when elevating an existing app, web workspace, product UI, marketing site, or major redesign to 2026 design quality through iterative visual evidence and independent multi-model critique.
- **Skip for** a tiny one-line CSS bugfix (fix and verify directly), greenfield static scaffolding before real product data/routes exist, or pixel-exact design-system migrations (use a dedicated visual-parity diff workflow).

---

## Hard Invariants (Non-Negotiable)

1. **Never self-grade.** The authoring/fixing agent must never score its own UI. Every scored round uses fresh, read-only judges.
2. **Isolated live candidate + real data only.** Always render and screenshot against an isolated candidate build/server on a free loopback port with real or faithfully seeded domain data. Never mutate running production ports/data, and never judge static sketches, Lorem Ipsum, or fake metrics/waveforms.
3. **Freeze the harness before Round 1.** Build, typecheck, unit/a11y checks, dead-control crawl, overflow check, and screenshot capture script must remain fixed across rounds so `new (prev)` deltas stay comparable. Keep `decision-log.tsv` out of git tracking (for example `/tmp/ui-hillclimb/<slug>/decision-log.tsv` or gitignored `output/ui-hillclimb/<slug>/decision-log.tsv`) so git reverts never erase run memory.
4. **One hypothesis per commit; revert regressions in full.** Stage only changed files (`git add <files>`, never `git add -A`). A tweak that "might help" never rides along on a failing or neutral round.
5. **Zero P0 ship blockers.** Dead controls (`#`, dead chevrons, silent clicks), horizontal overflow (`scrollWidth > innerWidth`), fixed/sticky/mobile-nav overlap or clipping, WCAG AA contrast failures (`< 4.5:1` body, `< 3:1` large/UI), or runtime console/5xx/network errors block convergence.
6. **Honesty gate.** Never award or claim a courtesy `10/10` (or `5/5`). If a gap requires an out-of-scope structural rewrite or product decision, name the structural ceiling plainly.

---

## The 6-Step Hill-Climbing Loop

### Step 0 — Lock View Inventory, Reference Bounds & Stop Predicate
1. **Enumerate every view and state:** every route, responsive drawer, sheet, modal, filter/search state, loading/empty/error state, and detail panel. Detail panels and mobile sub-views count as distinct surfaces.
2. **Pick 0–3 reference benchmarks (optional):** state explicitly what structural/craft quality to learn from each benchmark AND what must remain visibly original so the candidate never clones a reference skeleton.
3. **Lock the stop predicate:** default bar is **panel median `>= 8.5/10` overall, zero dimensions `< 7.5/10`, zero P0 blockers, minimum 2 scored improvement rounds after Round 0, hard cap 5 improvement rounds** (use user-supplied thresholds when stricter).

### Step 1 — Boot Isolated Candidate, Freeze Harness & Capture Round 0 Baseline
1. **Boot candidate on an isolated loopback port** (with isolated data dir/DB so live/prod instances stay untouched). Confirm health before capturing.
2. **Freeze the capture + mechanical gate harness:**
   - **Screenshot matrix (minimum required):**
     - Desktop `1440×900`: light + dark, above-the-fold, scrolled key sections, and open interactive states (menus, drawers, modals, detail panels).
     - Tablet `768×1024`: light (plus dark on primary views) verifying grid transitions, pagination, and drill-in flows.
     - Mobile `390×844`: light + dark, verifying navigation, bottom/fixed bars, drill-in + return/Back, and zero clipping (`320×568` stress check recommended for dense toolbars/workspaces).
   - **Mechanical checks (zero tolerance):**
     - Project build/typecheck/unit gate passes.
     - Dead-control crawl confirms every button, link, tab, chevron, and drawer item either routes cleanly, toggles visible state, or gives clear feedback (`0` dead items).
     - DOM layout check confirms `document.documentElement.scrollWidth <= window.innerWidth` at `1440px`, `768px`, and `390px` (and `320px` when checked).
     - Fixed/sticky header, player, and mobile nav bounds do not overlap or clip interactive controls or text.
     - Automated or measured contrast verification confirms WCAG AA in light & dark modes.
     - Runtime telemetry reports `0` console errors, `0` uncaught exceptions, `0` HTTP 5xx, and `0` failed API calls.
3. **Initialize `decision-log.tsv`:** copy [`templates/decision-log.tsv`](./templates/decision-log.tsv) to the gitignored run directory and log Round 0 (`round=0`, baseline `gate_status`, and screenshot dir).

### Step 2 — Run the 3-Family Independent Read-Only Judge Panel
1. **Verify judge seat availability before Round 0** (via your multi-model orchestrator or subagent config). Default 3-family panel:
   - **Gemini family:** highest-reasoning vision-capable Gemini model on the host
   - **Claude family:** highest-reasoning vision-capable Claude model on the host
   - **GPT family:** highest-reasoning vision-capable GPT/Codex model on the host
2. **Graceful degradation:** If a specific slug is unavailable on the host, pick the highest-reasoning vision-capable model in that same family. If an entire model family is unavailable, substitute a distinct available third family or run a 2-family panel and record the exact panel composition in both the scorecard and `decision-log.tsv`. **Never** fall back to self-grading.
3. **Prepare round pack & dispatch in parallel:** Write `BRIEF.md` and `README.txt` (manifest of `r<N>-*`, `r<N-1>-*`, and optional `ref-*` screenshot paths) inside the round folder, then dispatch all judges concurrently in **read-only mode** using [`references/judge-prompt.md`](./references/judge-prompt.md) and [`references/rubric-2026.md`](./references/rubric-2026.md). On Round `>= 1`, include Round `N-1` scores so every judge outputs `new (prev)`.

### Step 3 — Synthesize Consensus & Choose One Hypothesis
1. **Build the panel synthesis table:** compute per-dimension and overall medians (`Dimension | GPT | Gemini | Opus | Median`) using `new (prev)` notation.
2. **Rank targets:**
   - First: any **P0 ship blocker** (dead control, overflow, fixed-bar collision, contrast failure, runtime error, dishonest copy).
   - Second: **2–3 judge consensus** defects (highest confidence signal).
   - Third: verified **single-judge high-lift** defects or Laws of UX structural friction (e.g., cognitive load, choice overload, missing recognition/resume cues).
3. **Formulate one sharp hypothesis:** name the exact mechanism, files/selectors/tokens to change, and target dimension(s) before writing code. Read `decision-log.tsv` before deciding so attempts accumulate instead of repeating rejected ideas.

### Step 4 — Implement, Gate, Re-Capture, Re-Score & Keep-or-Revert
1. **Apply the focused change** within the project's existing framework/CSS tokens (no surprise stack rewrites). Remove AI-cliché filler from any updated UI copy.
2. **Rebuild candidate & run frozen harness:** confirm the mechanical gate passes and capture the full `r<N>-*` screenshot matrix. If the mechanical gate fails, fix within the hypothesis or revert before wasting a judge round.
3. **Dispatch fresh 3-family judges** on `r<N>-*` vs. `r<N-1>-*` (never reuse prior round judge threads).
4. **Apply strict keep-or-revert rule:**
   - **Keep & commit** (one commit per accepted win, staging only touched files) only when: mechanical gate is green AND panel overall median improves (or holds equal while materially simplifying code/chrome) with zero single-dimension regressions `>= 1.0` and zero new P0 blockers.
   - **Revert in full** otherwise (`git restore` / reset candidate edits cleanly).
   - **Append a row to `decision-log.tsv` either way** (`kept` or `reverted`).

### Step 5 — Push Past Plateaus
- If a round is reverted twice in a row or overall median stalls below target:
  1. **Pivot category** instead of micro-tweaking spacing/colors (e.g., move from visual styling to layout hierarchy, Laws of UX cognitive chunking, originality break from a copied reference skeleton, or copy/information architecture clarity).
  2. **Combine clean non-conflicting near-misses** or re-inspect live DOM/screenshots directly to catch subtle clipping/dark-mode bugs.
  3. **Respect structural ceilings:** stop when the stop predicate passes, the round cap hits, or remaining lifts require product/brand/backend decisions owned by the user.

### Step 6 — Deliver Proof & Clean Up
Report clearly with zero fabricated numbers or broken links:
1. Baseline-to-final `new (prev)` 3-family scorecard table (plus exact model slugs used).
2. Before/after screenshot paths covering desktop (`1440px`), tablet (`768px`), mobile (`390px`), and light/dark modes.
3. Path to `decision-log.tsv` plus kept vs. reverted iteration summary and landed commit SHAs.
4. Remaining gaps, structural ceilings, and any explicit product/brand calls left for the owner.
5. Confirmation that ephemeral preview tabs and isolated candidate servers were stopped cleanly (unless the user asked to retain a live preview).

---

## Decision Log Reference (`decision-log.tsv`)

Keep `decision-log.tsv` local and untracked/gitignored during the run using clean append-only TSV discipline:
- **Single-line cells only** (strip stray tabs/newlines; append-only; supersede wrong entries with a new row).
- **Spreadsheet safety:** prefix any cell beginning with `=`, `+`, `-`, or `@` with a single quote if opening in a spreadsheet.

Columns defined in [`templates/decision-log.tsv`](./templates/decision-log.tsv):

`ts`, `round`, `commit`, `hypothesis`, `change_summary`, `gpt_score`, `gemini_score`, `opus_score`, `median_before`, `median_after`, `delta`, `gate_status`, `verdict`, `evidence_dir`, `note`

Illustrative format example (illustrative only — record only directly observed values in real runs):

```tsv
ts	round	commit	hypothesis	change_summary	gpt_score	gemini_score	opus_score	median_before	median_after	delta	gate_status	verdict	evidence_dir	note
2026-12-09T01:00:00Z	0	a1b2c3d	Baseline capture on isolated port 3428	None	6.8	6.5	6.6	6.6	6.6	0.0	green	baseline	output/ui-hillclimb/app/r0	Dark mode icons low contrast; mobile bar clips footer
2026-12-09T01:25:00Z	1	e4f5a6b	Removing permanent trust rail restores reader column width and eliminates mobile nav overlap	Collapsed provenance to inline disclosure and adjusted player bottom inset	8.1	7.8	7.9	6.6	7.9	+1.3	green	kept	output/ui-hillclimb/app/r1	3-judge consensus fix; 0 console/overflow errors
```
