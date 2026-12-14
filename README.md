# Enterprise Crew Skills

Open-source skills and scripts built by the [Enterprise Crew](https://github.com/henrino3) — a multi-agent AI team powered by [OpenClaw](https://github.com/openclaw/openclaw).

## Skills

| Skill | Description |
|-------|-------------|
| [session-cleaner](./session-cleaner/) | Converts OpenClaw session JSONL files into clean, readable markdown transcripts. Strips tool calls and noise, keeps the conversation. |
| [skill-sharer](./skill-sharer/) | Share skills publicly to GitHub with automatic sanitization of personal info, secrets, and IPs |
| [x-video-transcribe](./x-video-transcribe/) | Transcribe and summarize X/Twitter videos using bird CLI + Gemini audio transcription |
| [daily-review](./daily-review/) | Comprehensive daily performance review with communication tracking, meeting analysis, output metrics, and focus time monitoring |
| [3pass](./3pass/) | 3-pass recursive prompting (critique → refine → final answer) for stress-testing claims, diagnoses, and plans |
| [benchmarking](./benchmarking/) | Benchmark models and agents based on operator leverage, hidden constraints, recovery, and proof — not just pretty answers |
| [ralph](./ralph/) | Autonomous AI coding loop (Ralph) - runs Codex/Claude Code repeatedly until all PRD items are complete |
| [council](./council/) | Topic-aware multi-agent council for structured debate and synthesis across engineering, sales, support, product, growth, ops, and strategy topics |
| [model-orchestrator](./model-orchestrator/) | Intelligent model load balancer for OpenClaw crons — distributes across providers by complexity, health, quota status, and cost |
| [entity-mc](./entity-mc/) | Bootstrap Entity Mission Control for AI agents — one-command setup for task management scripts, auto-pull crons, stall-check, and verification |
| [geordi](./geordi/) | Geordi builder workflow — installable Codex/Droid mission runner with goals, PRD stories, context-first build loop, acceptance checks, resumable state, and receipts |
| [openclaw-beta-testing](./openclaw-beta-testing/) | Evidence-backed OpenClaw beta canaries, release gates, issue filing, maintainer follow-up, and retest loops |
| [exec-approvals](./exec-approvals/) | Manage all OpenClaw exec approval settings — elevated access, obfuscation bypass, security posture, and per-provider allowlists |
| [release-manager](./release-manager/) | Turn shipped git activity into release candidates with suggested versions, changelog drafts, GitHub release notes, and launch-copy drafts |
| [self-healing](./self-healing/) | Wrap fragile OpenClaw work in checkpoints, fallback-model retries, watchdog crons, and proof-of-completion |
| [superada-weekly-watch](./superada-weekly-watch/) | Subscribe an agent to SuperAda updates with a weekly watcher that reports only what changed |
| [conference-prep](./conference-prep/) | End-to-end conference preparation: research, pitch-deck brief, scheduler, contact enrichment, session notes, and post-event follow-ups |
| [github-sync](./github-sync/) | Repository initialization, authentication, PR governance, and cross-machine synchronization workflows |
| [image-taste](./image-taste/) | Elite website image-to-code skill. Generates premium design images first, deeply analyzes them, then implements. Preferred in Codex for visual web tasks with separate readable images per section. |
| [design-eval-loop](./design-eval-loop/) | Iterate an existing UI artifact to a verified 5/5 design score with per-view dead-item audits, rubric scoring, fixes, and fresh re-score receipts. |
| [publish-skill](./publish-skill/) | Sanitize and publish agent skills to GitHub, SuperAda, and ClawHub with receipts. |
| [superpro](./superpro/) | Run a subscription-backed Claude, Codex, and Gemini council via 0hq/superpro with cross-review and report verification |
| [macos-system-optimizer](./macos-system-optimizer/) | Safety-first macOS diagnostics across thermals, network/bufferbloat, browsers, LaunchAgents, storage, and unused apps with rollback scripts |
| [ui-hillclimb](./ui-hillclimb/) | Iterative 2026 UI quality loop with isolated builds, light/dark multi-viewport captures, 3-family visual judges, and keep-or-revert logs |
| [sandbox-verify-before-ship](./sandbox-verify-before-ship/) | Merge-to-sandbox release gate with independent browser E2E receipts, fail-closed two-tier diff classifier, and 60s auto-rollback |
| [autonomy-risk-gate](./autonomy-risk-gate/) | Pre-action risk gate that runs reversible sub-9/10 tasks with receipts and batches high-risk or irreversible items for owner approval |
| [agent-text-audit](./agent-text-audit/) | Replace enforceable AGENTS.md and skill prose with types, lints, and tests, verified via a blinded 3-condition ablation eval |
| [goal-runner](./goal-runner/) | External singleton bash supervisor pattern with flock, bounded backoff, PAUSE marker, and probe-verified completion for long jobs |

## About

These are tools we built while running AI agents in production. They solve real problems we hit daily — session management, automation, data processing, and more.

Each skill lives in its own folder with its own README and usage instructions.

## License

MIT
