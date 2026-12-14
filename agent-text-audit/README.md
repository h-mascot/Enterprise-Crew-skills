# agent-text-audit

Audit unstructured agent-facing files (`AGENTS.md`, `CLAUDE.md`, rules, skills), convert enforceable claims into types, lints, and tests, and verify remaining prose through a blinded 3-condition ablation eval (`A` full, `B` domain-only, `C` minimal).

Inspired by Lauren Tan (`@poteto`).

## Guardrails

- Touches agent-facing text only; human-facing runbooks, specs, PRDs, and policies stay protected.
- Always works on a branch and stops at an open PR with before/after byte counts and ablation scores.

## Install

```sh
curl -sSf https://superada.ai/install/agent-text-audit | sh
```
