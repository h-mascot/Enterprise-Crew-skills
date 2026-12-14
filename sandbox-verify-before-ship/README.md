# sandbox-verify-before-ship

End-to-end release gate combining exact-SHA sandbox deployment, independent browser verification receipts, a fail-closed two-tier diff classifier, and code-only production promotion with 60-second auto-rollback.

## Included tools (Node 20+, zero dependencies)

- `scripts/classify-release-risk.mjs`: deterministic `<prod-sha>..<candidate-sha>` Tier 1 / Tier 2 release classifier
- `scripts/validate-sandbox-e2e-receipt.mjs`: fail-closed validator for sandbox E2E JSON receipts, video/screenshot SHA-256 digests, verifier independence, and zero-error telemetry
- `references/sandbox-e2e-receipt.schema.json`: JSON Schema (`sandbox-e2e-receipt/v1`)
- `references/two-tier-promotion-protocol.md`: full Tier 1/Tier 2 rules, kill switch, and rollback contract

## Install

```sh
curl -sSf https://superada.ai/install/sandbox-verify-before-ship | sh
```
