# autonomy-risk-gate

Simple pre-action gate that separates safe autonomous work from owner approvals. Actions under 9/10 risk that are reversible and non-critical run immediately with a receipt; anything 9/10+, irreversible, or critical waits in one batched Needs-Owner list.

## Install

```sh
curl -sSf https://superada.ai/install/autonomy-risk-gate | sh
```
