#!/usr/bin/env node
// Portable deterministic release risk classifier for <from-sha>..<to-sha>.
// Fail-closed: any unrecognized/ambiguous git range, non-ancestor history,
// empty diff, symlink/submodule change, non-toplevel --repo, corrupt
// .project-gate.json, unknown highRiskScope, or Tier-2 sensitive file touch
// classifies as `high_risk`.
//
// Zero external dependencies (Node 20+).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_VERSION = "sandbox-verify.release-risk/v1";
const SHA_RE = /^[0-9a-f]{40}$/;
const ALLOWED_MODES = new Set(["000000", "100644", "100755"]);
const ALLOWED_STATUSES = new Set(["A", "M", "D", "T"]);
const PROJECT_GATE_FILES = [".project-gate.json", ".project-gate.native-harness.json"];

export const KNOWN_PROJECT_GATE_SCOPES = new Map([
  ["permissions/RBAC", ["auth_tenancy_permissions"]],
  ["review gates", ["deploy_gate_ci_release"]],
  ["receipt/proof infrastructure", ["deploy_gate_ci_release"]],
  ["agent management", ["agent_management_helm"]],
  ["Execution boundary", ["agent_management_helm"]],
  ["notifications", ["billing_webhooks_delivery"]],
  ["migration/backfill", ["db_migrations"]],
  ["private defaults", ["auth_tenancy_permissions"]],
  ["search permission envelope", ["search_permission_envelope"]],
  ["runtime/provider contracts", ["agent_management_helm", "deploy_gate_ci_release"]],
  ["authority/receipt logic", ["auth_tenancy_permissions", "deploy_gate_ci_release"]],
  ["secret/private-default handling", ["auth_tenancy_permissions"]],
  ["command-exec / sandbox / egress proxy", ["agent_management_helm"]],
  ["WSS revocation / 6-wall admission", ["auth_tenancy_permissions", "agent_management_helm"]],
  ["release/proof gates", ["deploy_gate_ci_release"]],
]);

export const HIGH_RISK_RULES = [
  {
    id: "db_migrations",
    scope: "migration/backfill",
    description: "Database layer, schemas, migrations, or backfill scripts",
    patterns: [
      /^packages\/db\//i,
      /(^|[\\/._-])migrations?([\\/._-]|$)/i,
      /(^|[\\/._-])migrate([\\/._-]|$)/i,
      /(^|[\\/._-])backfill([\\/._-]|$)/i,
      /\.sql$/i,
      /(^|[\\/._-])schemas?(?=[\\/._-]|$).*\.(ts|tsx|js|mjs|cjs|json|prisma|graphql)$/i,
      /(^|\/)db\.(ts|tsx|js|mjs|cjs)$/i,
      /(^|\/)prisma\//i,
      /(^|\/)drizzle\//i,
      /^ops\/db-merge\//i,
      /^scripts\/(tenant|consolidation)\//i,
      /^packages\/server\/src\/engineering-import\//i,
      /^packages\/server\/src\/chat-v5\/genui\/publication([./-]|$)/i,
      /^packages\/server\/src\/routes\/business-onboarding-apply([./-]|$)/i,
      /^packages\/server\/src\/routes\/v5\/docs-folders([./-]|$)/i,
    ],
  },
  {
    id: "auth_tenancy_permissions",
    scope: "permissions/RBAC",
    description: "Auth, RBAC, permissions, tenancy, authority, access, cookies, secrets, or private defaults",
    patterns: [
      /^packages\/cookie\//i,
      /(^|[\\/._-])auth([\\/._-]|$)/i,
      /(^|[\\/._-])rbac([\\/._-]|$)/i,
      /(^|[\\/._-])permissions?([\\/._-]|$)/i,
      /(^|[\\/._-])tenancy([\\/._-]|$)/i,
      /(^|[\\/._-])tenants?([\\/._-]|$)/i,
      /(^|[\\/._-])principals?([\\/._-]|$)/i,
      /(^|[\\/._-])policy([\\/._-]|$)/i,
      /(^|[\\/._-])authority([\\/._-]|$)/i,
      /(^|[\\/._-])security([\\/._-]|$)/i,
      /(^|[\\/._-])secrets?([\\/._-]|$)/i,
      /(^|[\\/._-])credentials?([\\/._-]|$)/i,
      /(^|[\\/._-])crypto([\\/._-]|$)/i,
      /(^|[\\/._-])oauth([\\/._-]|$)/i,
      /(^|[\\/._-])tokens?([\\/._-]|$)/i,
      /(^|[\\/._-])sessions?(?=[\\/._-]|$).*\.(ts|js|mjs|cjs)$/i,
      /(^|[\\/._-])password-recovery([\\/._-]|$)/i,
      /(^|[\\/._-])private-defaults?([\\/._-]|$)/i,
      /(^|[\\/._-])middleware([\\/._-]|$)/i,
      /(^|\/)\.env(\.|$)/i,
      /(^|[\\/._-])route-classifier([\\/._-]|$)/i,
      /(^|[\\/._-])route-registry([\\/._-]|$)/i,
      /(^|[\\/._-])redaction([\\/._-]|$)/i,
      /(^|[\\/._-])visibility([\\/._-]|$)/i,
      /(^|[\\/._-])sharing([\\/._-]|$)/i,
      /(^|[\\/._-])public-doc-share([\\/._-]|$)/i,
      /(^|[\\/._-])memory-fence([\\/._-]|$)/i,
      /(^|[\\/._-])(access|admin|invite|org-settings|orgs-create|ownership|guard|scope-path|recoverable-realpath)([\\/._-]|$)/i,
      /(^|\/)routes\/.*(auth|permission|tenant|admin|secret|token|oauth|invite|recovery|security|rbac|access|policy|sharing|share|org|export|sync|redaction|visibility)/i,
      /^packages\/server\//i,
      /(?:[a-z])(Auth|Credentials?|Tokens?|Permissions?|Tenants?|Password|Secrets?)(?:[A-Z]|[./_-]|$)/,
      /(^|[\\/._-])(feature-flags|phase2-flags|v5-artifact-read|workspace-paths)/i,
      /(^|\/)public\/(sw|register-sw)\./i,
    ],
  },
  {
    id: "search_permission_envelope",
    scope: "search permission envelope",
    description: "Server-side search permission envelope",
    patterns: [
      /^packages\/server\/src\/.*search/i,
      /(^|[\\/._-])search[-_.]?permission/i,
    ],
  },
  {
    id: "billing_webhooks_delivery",
    scope: "notifications",
    description: "Billing, webhooks, notifications, external delivery, or integrations",
    patterns: [
      /(^|[\\/._-])billing([\\/._-]|$)/i,
      /(^|[\\/._-])stripe([\\/._-]|$)/i,
      /(^|[\\/._-])payments?([\\/._-]|$)/i,
      /(^|[\\/._-])webhooks?([\\/._-]|$)/i,
      /(^|[\\/._-])notifications?([\\/._-]|$)/i,
      /(^|[\\/._-])delivery([\\/._-]|$)/i,
      /(^|[\\/._-])email([\\/._-]|$)/i,
      /(^|[\\/._-])mailer([\\/._-]|$)/i,
      /(^|[\\/._-])slack([\\/._-]|$)/i,
      /(^|[\\/._-])channels([\\/._-]|$)/i,
      /(^|[\\/._-])connections?([\\/._-]|$)/i,
      /(^|[\\/._-])integrations?([\\/._-]|$)/i,
      /(^|[\\/._-])callbacks?([\\/._-]|$)/i,
      /(^|[\\/._-])fanout([\\/._-]|$)/i,
      /(^|[\\/._-])recipients?([\\/._-]|$)/i,
      /(^|[\\/._-])document-providers([\\/._-]|$)/i,
      /(^|[\\/._-])automations([\\/._-]|$)/i,
      /(^|[\\/._-])due-reminders([\\/._-]|$)/i,
      /(^|[\\/._-])stuck-nudge([\\/._-]|$)/i,
      /(^|[\\/._-])scheduler([\\/._-]|$)/i,
      /^packages\/server\/src\/task-events\//i,
      /^packages\/server\/src\/clickclack\//i,
    ],
  },
  {
    id: "agent_management_helm",
    scope: "agent management",
    description: "Agent management, execution boundary, command execution, broker, brain, plugins, or native runtime",
    patterns: [
      /(^|[\\/._-])helm([\\/._-]|$)/i,
      /(^|[\\/._-])egress([\\/._-]|$)/i,
      /(^|[\\/._-])seatbelt([\\/._-]|$)/i,
      /(^|[\\/._-])managed-storage-broker/i,
      /(^|\/)agents?(\/|$)/i,
      /^packages\/server\/src\/agent-/i,
      /(^|[\\/._-])(agent-identity|task-claims|machine-runs|executor)/i,
      /(^|\/)routes\/.*(agent|helm|deploy|terminal|mcp|swarm|machine-runs)/i,
      /(^|\/)swarm(\/|$)/i,
      /(^|\/)mcp(\/|$)/i,
      /(^|[\\/._-])terminal/i,
      /(^|\/)plugins(\/|$)/i,
      /(^|\/)provider-registry(\/|$)/i,
      /(^|\/)audit(\/|$)/i,
      /(^|\/)platform(\/|$)/i,
      /(^|\/)org-settings(\/|$)/i,
      /(^|\/)config(\/|$)/i,
      /^packages\/server\/src\/brain(\/|$)/i,
      /^packages\/server\/src\/chat-v5\//i,
      /^packages\/server\/src\/fs\//i,
      /^packages\/server\/src\/editor\//i,
      /^packages\/server\/src\/index\.ts$/i,
      /^packages\/server\/native\//i,
      /^packages\/server\/skills\//i,
      /^crates\//i,
      /^skills\//i,
      /^app-[^/]*-plugin\//i,
    ],
  },
  {
    id: "deploy_gate_ci_release",
    scope: "review gates",
    description: "Deploy, release/review/receipt gates, CI, package manifests, build configs, or ops",
    patterns: [
      /^deploy\.sh$/i,
      /^dev\.sh$/i,
      /^scripts\//i,
      /^ops\//i,
      /^\.github\//i,
      /^\.project-gate(\.[^/]+)?\.json$/i,
      /^\.ctrlrc\.json$/i,
      /^\.rsync-exclude$/i,
      /^Cargo\.(toml|lock)$/i,
      /^protocol\//i,
      /(^|\/)package\.json$/i,
      /(^|\/)package-lock\.json$/i,
      /(^|\/)pnpm-lock\.yaml$/i,
      /(^|\/)yarn\.lock$/i,
      /(^|\/)tsconfig[^/]*\.json$/i,
      /(^|\/)vitest[^/]*\.config\.[^/]+$/i,
      /(^|\/)vite[^/]*\.config\.[^/]+$/i,
      /(^|\/)Dockerfile[^/]*$/i,
      /(^|\/)docker-compose[^/]*$/i,
      /^electron\//i,
      /^packages\/protocol\//i,
      /^\.npmrc$/i,
      /^app\.config[^/]*$/i,
      /^agent-facing-updates\.json$/i,
      /^[^/]+\.(ya?ml|toml)$/i,
      /(^|[\\/._-])(gates?|receipts?|receipt-writer|release-info|review-invalidation|review-metadata-guard|proof)([\\/._-]|$)/i,
    ],
  },
];

function normalizePath(filePath) {
  return String(filePath).replace(/\\/g, "/").replace(/^\.\//, "");
}

function runGit(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function validateProjectGateContent(rawJson, sourceLabel) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, error: `unreadable project-gate JSON (${sourceLabel}): ${err.message}`, scopes: [] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: `project-gate file is not a JSON object: ${sourceLabel}`, scopes: [] };
  }
  if (parsed.highRiskScopes !== undefined && !Array.isArray(parsed.highRiskScopes)) {
    return { ok: false, error: `highRiskScopes must be an array in ${sourceLabel}`, scopes: [] };
  }
  const scopes = parsed.highRiskScopes || [];
  const unknown = scopes.filter((s) => typeof s !== "string" || !KNOWN_PROJECT_GATE_SCOPES.has(s));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `unrecognized highRiskScopes in ${sourceLabel}: ${unknown.join(", ")}`,
      scopes,
    };
  }
  return { ok: true, scopes };
}

function readGitBlobIfPresent(repo, sha, relPath) {
  try {
    runGit(repo, ["cat-file", "-e", `${sha}:${relPath}`]);
  } catch {
    return { present: false, content: null };
  }
  try {
    const content = runGit(repo, ["cat-file", "-p", `${sha}:${relPath}`]);
    return { present: true, ok: true, content };
  } catch (err) {
    return { present: true, ok: false, error: `unreadable git blob ${sha.slice(0, 12)}:${relPath}: ${err.message}` };
  }
}

function readProjectGatesFromCommits(repo, fromSha, toSha, explicitPath) {
  if (explicitPath) {
    const gatePath = resolve(explicitPath);
    if (!existsSync(gatePath)) {
      return { ok: false, error: `project-gate file not found: ${gatePath}`, scopes: [] };
    }
    try {
      return validateProjectGateContent(readFileSync(gatePath, "utf8"), gatePath);
    } catch (err) {
      return { ok: false, error: `unreadable project-gate file (${gatePath}): ${err.message}`, scopes: [] };
    }
  }
  const collected = new Set();
  for (const sha of [fromSha, toSha]) {
    for (const file of PROJECT_GATE_FILES) {
      const blob = readGitBlobIfPresent(repo, sha, file);
      if (!blob.present) continue;
      if (!blob.ok) return { ok: false, error: blob.error, scopes: [] };
      const check = validateProjectGateContent(blob.content, `${sha.slice(0, 12)}:${file}`);
      if (!check.ok) return check;
      for (const s of check.scopes) collected.add(s);
    }
  }
  return { ok: true, scopes: [...collected] };
}

export function parseRawDiffZ(rawOutput) {
  const entries = [];
  if (!rawOutput) return entries;
  const tokens = rawOutput.split("\0");
  if (tokens[tokens.length - 1] !== "") {
    throw new Error("unterminated git diff-tree --raw -z output");
  }
  const bodyLen = tokens.length - 1;
  if (bodyLen % 2 !== 0) {
    throw new Error("odd number of NUL-delimited tokens in git diff-tree --raw -z output");
  }
  for (let i = 0; i < bodyLen; i += 2) {
    const meta = tokens[i];
    const filePath = tokens[i + 1];
    if (!meta || !filePath) {
      throw new Error(`unexpected empty token at index ${i} in git diff-tree output`);
    }
    const m = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z][0-9]*)$/.exec(meta);
    if (!m) {
      throw new Error(`unexpected git diff-tree --raw entry: ${meta}`);
    }
    if (!ALLOWED_STATUSES.has(m[5])) {
      throw new Error(`unsupported git diff-tree status: ${m[5]} (${filePath})`);
    }
    entries.push({
      oldMode: m[1],
      newMode: m[2],
      status: m[5],
      file: normalizePath(filePath),
    });
  }
  return entries;
}

export function classifyChangedEntries(entries, options = {}) {
  const rules = options.rules || HIGH_RISK_RULES;
  const extraRules = options.extraRules || [];
  const allRules = [...rules, ...extraRules];
  const matchedRules = [];
  const files = [];

  for (const entry of entries) {
    const file = normalizePath(entry.file);
    files.push(file);

    if (!ALLOWED_MODES.has(entry.oldMode) || !ALLOWED_MODES.has(entry.newMode)) {
      const ruleName =
        entry.oldMode === "120000" || entry.newMode === "120000"
          ? "symlink_change"
          : entry.oldMode === "160000" || entry.newMode === "160000"
            ? "submodule_change"
            : "non_regular_mode_change";
      matchedRules.push({
        rule: ruleName,
        scope: "review gates",
        file,
        reason: `mode change (${entry.oldMode} -> ${entry.newMode})`,
      });
    }

    for (const rule of allRules) {
      if (rule.patterns.some((re) => re.test(file))) {
        matchedRules.push({
          rule: rule.id,
          scope: rule.scope,
          file,
        });
      }
    }
  }

  return {
    tier: matchedRules.length > 0 ? "high_risk" : "standard",
    matchedRules,
    files,
  };
}

export function classifyReleaseRisk({
  repo = process.cwd(),
  fromSha,
  toSha,
  projectGatePath = null,
  schemaVersion = SCHEMA_VERSION,
} = {}) {
  const baseResult = (override) => ({
    schema: schemaVersion,
    fromSha: fromSha || "",
    toSha: toSha || "",
    tier: "high_risk",
    failClosed: true,
    reason: "",
    matchedRules: [],
    highRiskScopes: [],
    files: [],
    ...override,
  });

  if (typeof fromSha !== "string" || !SHA_RE.test(fromSha)) {
    return baseResult({ reason: `malformed-from-sha: ${String(fromSha || "<empty>")}` });
  }
  if (typeof toSha !== "string" || !SHA_RE.test(toSha)) {
    return baseResult({ reason: `malformed-to-sha: ${String(toSha || "<empty>")}` });
  }
  if (fromSha === toSha) {
    return baseResult({ reason: "identical-from-and-to-sha" });
  }

  let resolvedRepo;
  try {
    resolvedRepo = realpathSync(resolve(repo));
    const gitTop = realpathSync(runGit(resolvedRepo, ["rev-parse", "--show-toplevel"]).trim());
    if (resolvedRepo !== gitTop) {
      return baseResult({ reason: `repo-must-be-git-toplevel: ${resolvedRepo} != ${gitTop}` });
    }
  } catch (err) {
    return baseResult({ reason: `invalid-git-repo: ${err.message}` });
  }

  try {
    const verifiedFrom = runGit(resolvedRepo, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${fromSha}^{commit}`,
    ]).trim();
    const verifiedTo = runGit(resolvedRepo, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${toSha}^{commit}`,
    ]).trim();
    if (verifiedFrom !== fromSha || verifiedTo !== toSha) {
      return baseResult({ reason: "commit-verification-mismatch" });
    }
  } catch (err) {
    return baseResult({
      reason: `unresolvable-git-commit: ${err.stderr ? String(err.stderr).trim() : err.message}`,
    });
  }

  const gateInfo = readProjectGatesFromCommits(resolvedRepo, fromSha, toSha, projectGatePath);
  if (!gateInfo.ok) {
    return baseResult({
      reason: `project-gate-fail-closed: ${gateInfo.error}`,
      highRiskScopes: gateInfo.scopes,
    });
  }

  try {
    runGit(resolvedRepo, ["merge-base", "--is-ancestor", fromSha, toSha]);
  } catch {
    return baseResult({
      reason: "non-ancestor-git-range",
      highRiskScopes: gateInfo.scopes,
    });
  }

  let entries;
  try {
    const raw = runGit(resolvedRepo, [
      "-c",
      "diff.ignoreSubmodules=none",
      "-c",
      "diff.relative=false",
      "diff-tree",
      "-r",
      "--root",
      "--raw",
      "-z",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      fromSha,
      toSha,
      "--",
    ]);
    entries = parseRawDiffZ(raw);
  } catch (err) {
    return baseResult({
      reason: `git-diff-tree-failed: ${err.message}`,
      highRiskScopes: gateInfo.scopes,
    });
  }

  if (entries.length === 0) {
    return baseResult({
      reason: "empty-diff-range",
      highRiskScopes: gateInfo.scopes,
    });
  }

  const classified = classifyChangedEntries(entries);
  const isHighRisk = classified.tier === "high_risk";
  return {
    schema: schemaVersion,
    fromSha,
    toSha,
    tier: classified.tier,
    failClosed: false,
    reason: isHighRisk
      ? `matched ${classified.matchedRules.length} high-risk rule(s) across ${classified.files.length} changed file(s)`
      : `all ${classified.files.length} changed file(s) are standard tier`,
    matchedRules: classified.matchedRules,
    highRiskScopes: gateInfo.scopes,
    files: classified.files,
  };
}

export function parseCliArgs(argv) {
  const opts = {
    repo: process.cwd(),
    fromSha: "",
    toSha: "",
    projectGatePath: null,
    requireStandard: false,
  };
  let sawFromOrTo = false;
  let sawRange = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo") {
      if (i + 1 >= argv.length) throw new Error("--repo requires a value");
      opts.repo = argv[++i];
    } else if (arg === "--from") {
      if (i + 1 >= argv.length) throw new Error("--from requires a value");
      if (sawRange) throw new Error("cannot combine --range with --from/--to");
      sawFromOrTo = true;
      opts.fromSha = argv[++i];
    } else if (arg === "--to") {
      if (i + 1 >= argv.length) throw new Error("--to requires a value");
      if (sawRange) throw new Error("cannot combine --range with --from/--to");
      sawFromOrTo = true;
      opts.toSha = argv[++i];
    } else if (arg === "--range") {
      if (i + 1 >= argv.length) throw new Error("--range requires a value");
      if (sawFromOrTo || sawRange) throw new Error("conflicting --range/--from/--to arguments");
      sawRange = true;
      const range = argv[++i];
      const parts = range.split("..");
      if (parts.length !== 2 || range.includes("...")) {
        throw new Error(`ambiguous --range (expected <from-sha>..<to-sha>): ${range}`);
      }
      opts.fromSha = parts[0];
      opts.toSha = parts[1];
    } else if (arg === "--project-gate") {
      if (i + 1 >= argv.length) throw new Error("--project-gate requires a value");
      opts.projectGatePath = argv[++i];
    } else if (arg === "--require-standard") {
      opts.requireStandard = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function runCli(argv = process.argv.slice(2), schemaVersion = SCHEMA_VERSION) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const out = {
      schema: schemaVersion,
      fromSha: "",
      toSha: "",
      tier: "high_risk",
      failClosed: true,
      reason: `cli-error: ${err.message}`,
      matchedRules: [],
      highRiskScopes: [],
      files: [],
    };
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    return 78;
  }

  if (opts.help) {
    process.stdout.write(
      "Usage: classify-release-risk.mjs (--from <40-hex> --to <40-hex> | --range <from>..<to>) [--repo <dir>] [--project-gate <path>] [--require-standard]\n",
    );
    return 0;
  }

  const result = classifyReleaseRisk({ ...opts, schemaVersion });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.failClosed) return 78;
  if (opts.requireStandard && result.tier !== "standard") return 78;
  return 0;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exit(runCli(process.argv.slice(2)));
}
