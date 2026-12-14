---
name: superpro
description: Run a multi-model AI Council using signed-in CLI subscriptions (Claude, Codex, Gemini) for cross-examined synthesis via 0hq/superpro without API token billing.
---

# SuperPro

Run the open-source [`0hq/superpro`](https://github.com/0hq/superpro) multi-model Council with existing signed-in subscription CLIs on your machine. Set `SUPERPRO_BIN` if the binary is outside `PATH`.

## Subscription routes

Use `--sub --mode council` with your configured model aliases. A default Council run collects two independent answers per flagship model, runs two peer-review legs, writes a final synthesis, and checks for omitted ideas.

| Stage | Subscription route example |
| --- | --- |
| Independent Claude answers | Claude subscription CLI route |
| Independent GPT answers | Codex subscription CLI route |
| Independent Gemini answers | Gemini subscription CLI route |
| Distillation and review | Multi-model peer review via subscription routes |
| Final synthesis and omitted ideas | Lead synthesizer via subscription route |

Use credentials already signed in on the host. If a stage hits a quota, login, or routing failure, stop and report that blocked leg instead of falling back silently to paid API billing.

## Run and verify

Put the task and needed context into a prompt file using content cleared for all configured providers. SuperPro stores the prompt, leg outputs, and synthesis inside the run directory it prints at startup.

```sh
"${SUPERPRO_BIN:-superpro}" --sub --mode council --dry-run -f "$prompt_file"
"${SUPERPRO_BIN:-superpro}" --sub --mode council --yes -f "$prompt_file"
```

Pass `--runs 1` for a lighter Council that keeps peer review and synthesis intact. For a quick smoke check, pass `--runs 1 --no-search` with a small self-contained prompt. The dry run lists planned legs and routes; printed dollar numbers reflect list-price equivalents for those calls.

Keep the exact run directory printed by the CLI. If a run stops midway, verify `run.json` records `backend: sub`, then resume it with `superpro --sub --resume "$run_dir" --yes`.

Read `report.md` for the synthesized answer. In `report.json`, check that the final answer, every requested model leg, and the review stages are present. Verify completed calls record `backend: sub`, the expected `route` and `sub_model`, and zero API cost. Report any failed stages and link the saved report.
