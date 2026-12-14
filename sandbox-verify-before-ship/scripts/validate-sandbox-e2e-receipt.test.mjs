import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeFileSha256,
  signReceiptPayload,
  validateSandboxE2eReceipt,
} from "./validate-sandbox-e2e-receipt.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(__dirname, "validate-sandbox-e2e-receipt.mjs");
const SHA = "1111111111111111111111111111111111111111";
const OTHER_SHA = "2222222222222222222222222222222222222222";
const NOW = Date.parse("2026-12-07T23:55:00Z");

function createFixture(mutate = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "ec-receipt-test-"));
  const artDir = join(dir, "artifacts");
  mkdirSync(artDir, { recursive: true });
  const videoPath = join(artDir, "run.webm");
  const shotPath = join(artDir, "01-main.png");
  writeFileSync(videoPath, Buffer.from("fake-webm-video-bytes-123456"));
  writeFileSync(shotPath, Buffer.from("fake-png-screenshot-bytes-7890"));
  const videoMeta = computeFileSha256(videoPath);
  const shotMeta = computeFileSha256(shotPath);

  const receipt = {
    schema: "ec.sandbox-e2e-receipt/v1",
    candidateSha: SHA,
    sandbox: {
      url: "https://sandbox.example.com",
      versionEndpoint: "https://sandbox.example.com/api/version",
      observedSha: SHA,
      verifiedAt: "2026-12-07T23:50:00Z",
      testAccount: "e2e-disposable@sandbox.local",
    },
    actors: {
      authorId: "agent-author-a",
      verifierId: "agent-verifier-b",
      verifierRunId: "run-verify-001",
    },
    telemetry: {
      consoleErrors: 0,
      uncaughtPageErrors: 0,
      http5xx: 0,
      failedApiRequests: 0,
    },
    artifacts: {
      video: {
        path: "artifacts/run.webm",
        sha256: videoMeta.sha256,
        bytes: videoMeta.bytes,
      },
      screenshots: [
        {
          flow: "main-flow",
          path: "artifacts/01-main.png",
          sha256: shotMeta.sha256,
          bytes: shotMeta.bytes,
        },
      ],
    },
    flows: [
      {
        name: "main-flow",
        status: "pass",
        screenshot: "artifacts/01-main.png",
      },
    ],
    generatedAt: "2026-12-07T23:51:00Z",
  };

  mutate(receipt, dir);
  const receiptPath = join(dir, "receipt.json");
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  return { dir, receiptPath, receipt };
}

test("B1 Prove-It: symlinked portable CLI invocation fails closed (exit 78)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ec-receipt-sym-"));
  try {
    const link = join(dir, "validate-sandbox-e2e-receipt.mjs");
    symlinkSync(CLI_PATH, link);
    const run = spawnSync(
      process.execPath,
      [link, "--receipt", "/nonexistent/invalid.json", "--expected-sha", "not-a-sha"],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 78);
    assert.match(run.stderr, /RECEIPT_FAIL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("accepts valid receipt and optional HMAC signature", () => {
  const secret = "super-secret-hmac-key-2026";
  const fx = createFixture((r) => {
    r.signature = signReceiptPayload(r, secret, "k1");
  });
  try {
    const res = validateSandboxE2eReceipt({
      receiptPath: fx.receiptPath,
      expectedSha: SHA,
      nowMs: NOW,
      prodUrl: "https://prod.example.com",
      hmacSecret: secret,
      requireSignature: true,
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.signed, true);
    assert.equal(res.flowsPassed, 1);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("rejects self-verification, Unicode/ZWSP, telemetry errors, ./video reuse, prod FQDN dot, traversal, and symlink escape", () => {
  const cases = [
    ["self-verify", (r) => { r.actors.verifierId = " AGENT-AUTHOR-A "; }, "verifier-not-independent"],
    ["ZWSP bypass", (r) => { r.actors.verifierId = "agent-author-a\u200b"; }, "actors.verifierId must be a clean"],
    ["console error", (r) => { r.telemetry.consoleErrors = 1; }, "telemetry.consoleErrors"],
    ["http 5xx", (r) => { r.telemetry.http5xx = 2; }, "telemetry.http5xx"],
    ["failed api", (r) => { r.telemetry.failedApiRequests = 1; }, "telemetry.failedApiRequests"],
    ["observed sha drift", (r) => { r.sandbox.observedSha = OTHER_SHA; }, "sandbox-version-readback-mismatch"],
    ["prod FQDN dot", (r) => {
      r.sandbox.url = "https://prod.example.com.";
      r.sandbox.versionEndpoint = "https://prod.example.com./api/version";
    }, "must not target production"],
    ["./artifacts video reuse", (r) => {
      r.artifacts.screenshots[0].path = "./artifacts/run.webm";
      r.artifacts.screenshots[0].sha256 = r.artifacts.video.sha256;
      r.artifacts.screenshots[0].bytes = r.artifacts.video.bytes;
    }, "duplicate or colliding artifact path"],
    ["path traversal", (r) => { r.artifacts.video.path = "../etc/passwd"; }, "path traversal rejected"],
    ["symlink artifact", (r, dir) => {
      symlinkSync(join(dir, "artifacts/run.webm"), join(dir, "artifacts/link.webm"));
      r.artifacts.video.path = "artifacts/link.webm";
    }, "symlink rejected"],
    ["failed flow", (r) => { r.flows[0].status = "fail"; }, 'status must be "pass"'],
    ["sha256 mismatch", (r) => { r.artifacts.video.sha256 = "0".repeat(64); }, "sha256 mismatch"],
  ];

  for (const [label, mutate, expectedSubstr] of cases) {
    const fx = createFixture(mutate);
    try {
      const res = validateSandboxE2eReceipt({
        receiptPath: fx.receiptPath,
        expectedSha: SHA,
        nowMs: NOW,
        prodUrl: "https://prod.example.com",
      });
      assert.equal(res.ok, false, `expected failure for ${label}`);
      assert.ok(
        res.errors.some((e) => e.includes(expectedSubstr)),
        `${label}: expected "${expectedSubstr}" in ${JSON.stringify(res.errors)}`,
      );
    } finally {
      rmSync(fx.dir, { recursive: true, force: true });
    }
  }
});
