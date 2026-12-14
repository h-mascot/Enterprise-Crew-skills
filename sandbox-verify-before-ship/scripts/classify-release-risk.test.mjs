import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyReleaseRisk } from "./classify-release-risk.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(__dirname, "classify-release-risk.mjs");

function makeTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "ec-risk-test-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "README.md"), "# base\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD");
  return { dir, git, baseSha };
}

function commitFile(repo, relPath, content = "x\n") {
  const full = join(repo.dir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  repo.git("add", relPath);
  repo.git("commit", "-q", "-m", `touch ${relPath}`);
  return repo.git("rev-parse", "HEAD");
}

test("B1 Prove-It: symlinked portable CLI invocation fails closed (exit 78)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ec-risk-sym-"));
  try {
    const link = join(dir, "classify-release-risk.mjs");
    symlinkSync(CLI_PATH, link);
    const run = spawnSync(
      process.execPath,
      [link, "--from", "bad", "--to", "bad", "--require-standard"],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 78);
    assert.equal(JSON.parse(run.stdout).failClosed, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("classifies standard UI/docs/test changes as standard", () => {
  const repo = makeTempRepo();
  try {
    const sha = commitFile(repo, "packages/app/src/components/Banner.tsx", "export const Banner = () => null;\n");
    const res = classifyReleaseRisk({ repo: repo.dir, fromSha: repo.baseSha, toSha: sha });
    assert.equal(res.tier, "standard");
    assert.equal(res.failClosed, false);
    assert.deepEqual(res.files, ["packages/app/src/components/Banner.tsx"]);
    assert.equal(res.matchedRules.length, 0);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("classifies DB, auth, webhook, and case-varied gate/deploy files as high_risk", () => {
  const cases = [
    ["Packages/DB/src/schema.ts", "db_migrations"],
    ["packages/server/src/schema.ts", "db_migrations"],
    ["packages/server/src/brand/brand-theme-schema.ts", "db_migrations"],
    ["packages/server/src/auth/login.ts", "auth_tenancy_permissions"],
    ["packages/server/src/session.ts", "auth_tenancy_permissions"],
    ["packages/server/src/chat-v5/access.ts", "auth_tenancy_permissions"],
    ["packages/server/src/feature-flags.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/v5/team-agent-webhooks.ts", "billing_webhooks_delivery"],
    ["packages/server/src/due-reminders.ts", "billing_webhooks_delivery"],
    ["packages/server/src/stuck-nudge.ts", "billing_webhooks_delivery"],
    ["packages/server/src/chat-v5/external-payload.ts", "agent_management_helm"],
    ["packages/server/src/chat-v5/genui/actions.ts", "agent_management_helm"],
    ["packages/server/src/editor/reviews.ts", "agent_management_helm"],
    ["packages/server/src/routes/v5/team.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/v5/people.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/v5/chat.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/workspace.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/fleet-status.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/onboarding-v2-intelligence.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/core.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/docs.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/chat.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/chat-model-registry.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/tts.ts", "auth_tenancy_permissions"],
    ["packages/server/src/routes/space-routes.ts", "auth_tenancy_permissions"],
    ["packages/server/src/dashboards/cursor.ts", "auth_tenancy_permissions"],
    ["packages/server/src/crews-routes.ts", "auth_tenancy_permissions"],
    ["packages/server/src/document-objects.ts", "auth_tenancy_permissions"],
    ["packages/server/src/activity-events.ts", "auth_tenancy_permissions"],
    ["packages/server/src/activity-spine-events.ts", "auth_tenancy_permissions"],
    ["packages/server/src/node-operations.ts", "auth_tenancy_permissions"],
    ["packages/server/src/task-accountability.ts", "auth_tenancy_permissions"],
    ["packages/server/src/onboarding-v3-directory.ts", "auth_tenancy_permissions"],
    ["packages/server/src/brand/brand-website-extract.ts", "auth_tenancy_permissions"],
    ["packages/server/src/sentry.ts", "auth_tenancy_permissions"],
    ["packages/server/src/new-top-level-router.ts", "auth_tenancy_permissions"],
    ["packages/app/src/lib/browserAuth.ts", "auth_tenancy_permissions"],
    ["packages/app/src/lib/browserCredentialStore.ts", "auth_tenancy_permissions"],
    ["packages/server/src/editor/editor-realtime.ts", "agent_management_helm"],
    ["packages/server/src/editor/index.ts", "agent_management_helm"],
    ["packages/server/src/fs/mutation-guard.ts", "agent_management_helm"],
    ["packages/server/src/editor/agent-doc-sessions.ts", "agent_management_helm"],
    ["packages/server/src/routes/doing-gate.ts", "deploy_gate_ci_release"],
    ["packages/server/src/routes/v5/docs-receipt.ts", "deploy_gate_ci_release"],
    ["packages/server/src/release-info.ts", "deploy_gate_ci_release"],
    ["packages/server/src/receipt-writer.ts", "deploy_gate_ci_release"],
    ["Deploy.sh", "deploy_gate_ci_release"],
    ["Scripts/promotion-gate.sh", "deploy_gate_ci_release"],
  ];
  for (const [relPath, expectedRule] of cases) {
    const repo = makeTempRepo();
    try {
      const sha = commitFile(repo, relPath);
      const res = classifyReleaseRisk({ repo: repo.dir, fromSha: repo.baseSha, toSha: sha });
      assert.equal(res.tier, "high_risk", `expected high_risk for ${relPath}`);
      assert.ok(
        res.matchedRules.some((r) => r.rule === expectedRule),
        `expected rule ${expectedRule} for ${relPath}, got ${JSON.stringify(res.matchedRules)}`,
      );
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  }
});

test("fails closed on identical SHAs, empty diffs, diff.ignoreSubmodules=all, symlinks, and commit-tree unknown scopes", () => {
  const repo = makeTempRepo();
  try {
    const same = classifyReleaseRisk({ repo: repo.dir, fromSha: repo.baseSha, toSha: repo.baseSha });
    assert.equal(same.tier, "high_risk");
    assert.equal(same.failClosed, true);

    repo.git("commit", "--allow-empty", "-q", "-m", "empty");
    const emptySha = repo.git("rev-parse", "HEAD");
    const emptyRes = classifyReleaseRisk({ repo: repo.dir, fromSha: repo.baseSha, toSha: emptySha });
    assert.equal(emptyRes.failClosed, true);

    const nextSha = commitFile(repo, "packages/app/src/views/Home.tsx");
    const reversed = classifyReleaseRisk({ repo: repo.dir, fromSha: nextSha, toSha: repo.baseSha });
    assert.equal(reversed.failClosed, true);
    assert.equal(reversed.reason, "non-ancestor-git-range");

    repo.git("config", "diff.ignoreSubmodules", "all");
    repo.git("update-index", "--add", "--cacheinfo", `160000,${repo.baseSha},sub`);
    repo.git("commit", "-q", "-m", "sub");
    const subSha = repo.git("rev-parse", "HEAD");
    const subRes = classifyReleaseRisk({ repo: repo.dir, fromSha: nextSha, toSha: subSha });
    assert.equal(subRes.tier, "high_risk");
    assert.ok(subRes.matchedRules.some((r) => r.rule === "submodule_change"));

    const gateSha = commitFile(
      repo,
      ".project-gate.json",
      JSON.stringify({ highRiskScopes: ["unrecognized custom scope"] }),
    );
    const gateRes = classifyReleaseRisk({ repo: repo.dir, fromSha: subSha, toSha: gateSha });
    assert.equal(gateRes.tier, "high_risk");
    assert.equal(gateRes.failClosed, true);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});
