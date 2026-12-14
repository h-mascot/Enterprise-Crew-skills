# UI Hill-Climb Judge Dispatch & Scorecard Protocol

Reference protocol for [`../SKILL.md`](../SKILL.md).

---

## 1. Coordinator Dispatch Checklist

1. **Verify judge seats once:** Before dispatching Round 0, confirm available vision-capable models across three distinct model families on your host:
   - Flagship Gemini vision model
   - Flagship Claude vision model
   - Flagship GPT/Codex vision model
   If any slug is absent, select the highest-reasoning vision-capable equivalent in that family; if a family is unavailable, substitute a distinct available family or run 2 families and note the panel makeup explicitly in the final report.
2. **Isolate & freeze:** Capture screenshots from the isolated candidate server across `1440×900`, `768×1024`, and `390×844` (light & dark, plus interactive states) and store them in an untracked directory (for example `/tmp/ui-hillclimb/<slug>/round-<N>/`).
3. **Write round manifest (`README.txt`) and `BRIEF.md`** inside the round directory before launching judges.
4. **Launch all judges concurrently in read-only mode:** Every round uses **fresh** judge runs (never reuse the fixer or a previous round's judge context). Pass the identical `BRIEF.md`, `README.txt` path, source directory, and [`rubric-2026.md`](./rubric-2026.md) path to every judge.

---

## 2. Round `BRIEF.md` Template

Write this file at `{{ROUND_DIR}}/BRIEF.md` before each scoring wave (substitute every `{{...}}` dispatch variable with real values for the round):

```md
# Visual & UX Design Evaluation Brief — {{PROJECT_NAME}} (Round {{ROUND_NUM}})

## 1. Product, Users & Goal
- **Product:** {{PRODUCT_ONE_LINER}}
- **Primary users & core tasks:** {{PRIMARY_TASKS}}
- **Candidate URL (isolated loopback):** {{CANDIDATE_URL}}
- **Source root (read-only inspection):** {{REPO_ROOT}}

## 2. What Changed Since Previous Round
- **Round summary:** {{ROUND_CHANGES_OR_BASELINE}}
- **Prior round scores (for new (prev) comparison; omit on Round 0):**
  {{PRIOR_SCORES_TABLE}}

## 3. Screenshot Manifest
Read `{{ROUND_DIR}}/README.txt` first. It lists every screenshot in this round:
- Current round (`r{{ROUND_NUM}}-*`): desktop `1440px` (light/dark, primary + interactive states), tablet `768px`, mobile `390px` (light/dark).
- Previous round (`r{{PREV_ROUND_NUM}}-*`): included on Round >= 1 for delta comparison.
- Reference benchmarks (`ref-*`, optional): {{REFERENCE_NOTES_AND_ORIGINALITY_BOUNDARY}}

## 4. Known Domain Rules & Non-Goals
- {{TRUTHFUL_CONSTRAINTS_EG_NO_FAKE_DATA_OR_OUT_OF_SCOPE_BACKEND}}
- Optional project-specific rubric dimensions (if any): {{DOMAIN_DIMENSIONS_OR_NONE}}
```

---

## 3. Verbatim Read-Only Judge Prompt Template

Send this prompt verbatim (filling only `{{...}}` slots) to each of the 3 model-family judges in parallel:

```text
Act as an independent, read-only senior visual design and UX judge for {{PROJECT_NAME}}.
This is a strictly READ-ONLY evaluation: do not edit, create, move, or delete any file; do not commit; do not start or stop servers; and do not spawn subagents.

1. Read {{ROUND_DIR}}/BRIEF.md and {{ROUND_DIR}}/README.txt first.
2. Read the scoring rubric at {{RUBRIC_PATH}} (for example references/rubric-2026.md) in full before scoring.
3. Inspect the actual screenshot image files listed in README.txt across all viewports (1440px desktop, 768px tablet, 390px mobile), light and dark themes, and interactive states, plus prior-round/reference images when present.
4. Read the relevant source markup/CSS files in {{REPO_ROOT}} for any control, contrast token, z-index, or state behavior you cite — judge the real rendered UI and shipped code, never intent.

Rules:
- Follow every P0 hard-cap rule and anti-inflation anchor in rubric-2026.md. Never award a courtesy 10/10.
- If a prior round score is in BRIEF.md, report every score as `new (prev)` (for example `8 (7)` or `7.5 (6)`). On Round 0, write `score (—)`.
- Cite exact screenshot filenames (e.g. `r2-mobile-dark.png`) and exact file/CSS selectors or visible strings for every finding.
- Keep your full reply crisp and under 800 words using this exact structure:

### 1. Scorecard (0–10, `new (prev)`)
Table with columns: `Dimension | Score (prev) | Screenshot / Selector Evidence` covering all 10 rubric dimensions (plus any domain dimensions in BRIEF.md) and a final `Overall (median)` row.

### 2. P0 Ship Blockers
Bullet list of any dead controls, horizontal overflow, fixed-bar overlap/clipping, WCAG AA contrast failures, runtime errors, or dishonest copy/data. Write `None observed.` if clean.

### 3. Top 8 Ranked Concrete Changes
Numbered 1–8 in descending order of expected score lift. Every item MUST include:
- File & CSS selector / component / exact copy string
- Exact change to make
- Target rubric dimension(s)
- Screenshot citation

### 4. Reference Benchmark Gaps & Originality Audit
Where the candidate still trails reference craft, AND where it mimics a reference skeleton too literally instead of owning its own visual identity.

### 5. Overall Verdict & Structural Ceilings
2–3 candid sentences stating whether this round is ready to ship and naming any structural ceiling that styling/copy changes alone cannot resolve.
```

---

## 4. Coordinator Multi-Judge Synthesis Format

After all judges return, synthesize into a single round table using the multi-judge `new (prev)` convention per seat and median:

```md
### Round {{ROUND_NUM}} Judge Panel (`new (prev)`)

Panel seats: GPT (`{{GPT_MODEL}}`), Gemini (`{{GEMINI_MODEL}}`), Opus (`{{OPUS_MODEL}}`)

| Dimension | GPT | Gemini | Opus | Median |
| --- | --- | --- | --- | --- |
| 1. Visual hierarchy & 10-second clarity | 8 (7) | 8 (7) | 7.5 (7) | 8 (7) |
| 2. Typography & editorial craft | 8 (7) | 7.5 (7) | 8 (7) | 8 (7) |
| ... | ... | ... | ... | ... |
| **Overall median** | **8.0 (7.0)** | **7.5 (6.5)** | **7.5 (7.0)** | **7.5 (7.0)** |

- **P0 blockers:** ...
- **2–3 judge consensus fixes:** ...
- **Selected single hypothesis for Round {{NEXT_ROUND}}:** ...
```
