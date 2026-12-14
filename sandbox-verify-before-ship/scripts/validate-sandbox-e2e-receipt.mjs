#!/usr/bin/env node
// Portable Sandbox E2E Verification Receipt validator (fail-closed).
//
// Validates a structured (and optionally HMAC-SHA256 signed) Sandbox E2E evidence
// manifest for an exact 40-hex candidate SHA:
//   - exact candidateSha match & sandbox versionEndpoint observedSha readback proof
//   - distinct verifier agent/run ID (NFKC + no Cc/Cf control/invisible chars;
//     verifierId !== authorId; verifierRunId !== authorRunId)
//   - hard zero-error telemetry (0 consoleErrors, 0 uncaughtPageErrors, 0 http5xx, 0 failedApiRequests)
//   - TOCTOU-hardened on-disk SHA-256 verification of non-empty video + >=1 screenshot
//     (O_RDONLY|O_NOFOLLOW|O_NONBLOCK + fstatSync regular-file & (dev,ino) verification,
//     rejects traversal, symlinks, hardlinks, case-folded collisions, and video reuse)
//   - passing flow checklist with unique flow names bound to verified screenshots
//   - strict RFC 3339 freshness bounds (capped maxAgeSeconds <= 7 days) & non-prod host/port guard
//   - optional constant-time HMAC-SHA256 signature verification (fail-closed whenever configured)
//
// Zero external dependencies (Node 20+).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ACCEPTED_SCHEMAS = new Set([
  "ec.sandbox-e2e-receipt/v1",
  "sandbox-e2e-receipt/v1",
]);

const SHA40_RE = /^[0-9a-f]{40}$/;
const SHA64_RE = /^[0-9a-f]{64}$/;
const RFC3339_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const INVISIBLE_OR_CONTROL_RE = /[\p{Cc}\p{Cf}]/u;

const DEFAULT_MAX_AGE_SECONDS = 86400; // 24 hours
const MAX_ALLOWED_AGE_SECONDS = 7 * 86400; // 7 days hard cap
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024; // 2 MiB
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024; // 256 MiB
const MAX_SCREENSHOTS = 100;
const MAX_FLOWS = 100;
const HASH_CHUNK_BYTES = 64 * 1024;

const SAFE_OPEN_FLAGS =
  fsConstants.O_RDONLY |
  (fsConstants.O_NOFOLLOW || 0) |
  (fsConstants.O_NONBLOCK || 0);

function openRegularFileSafely(filePath, maxBytes, expectedStat = null) {
  let fd;
  try {
    fd = openSync(filePath, SAFE_OPEN_FLAGS);
  } catch (err) {
    return { ok: false, error: `cannot safely open regular file (${err.code || err.message})` };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      closeSync(fd);
      return { ok: false, error: "not a regular file" };
    }
    if (expectedStat && (st.dev !== expectedStat.dev || st.ino !== expectedStat.ino)) {
      closeSync(fd);
      return { ok: false, error: "file changed between stat and open (TOCTOU)" };
    }
    if (st.size <= 0) {
      closeSync(fd);
      return { ok: false, error: "file is empty" };
    }
    if (st.size > maxBytes) {
      closeSync(fd);
      return { ok: false, error: `file exceeds max size (${maxBytes} bytes)` };
    }
    return { ok: true, fd, stat: st };
  } catch (err) {
    try {
      closeSync(fd);
    } catch {
      // ignore
    }
    return { ok: false, error: err.message };
  }
}

export function computeFileSha256(filePath, { maxBytes = MAX_ARTIFACT_BYTES, expectedStat = null } = {}) {
  const opened = openRegularFileSafely(filePath, maxBytes, expectedStat);
  if (!opened.ok) {
    throw new Error(opened.error);
  }
  const { fd, stat } = opened;
  const hash = createHash("sha256");
  const buf = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
  let totalBytes = 0;
  try {
    while (true) {
      const n = readSync(fd, buf, 0, HASH_CHUNK_BYTES, null);
      if (n <= 0) break;
      totalBytes += n;
      if (totalBytes > maxBytes) {
        throw new Error(`file grew beyond max size (${maxBytes} bytes) while reading`);
      }
      hash.update(n === HASH_CHUNK_BYTES ? buf : buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return { sha256: hash.digest("hex"), bytes: totalBytes, dev: stat.dev, ino: stat.ino };
}

function readJsonFileSafely(filePath) {
  let absPath;
  let linkStat;
  try {
    absPath = resolve(filePath);
    linkStat = lstatSync(absPath);
  } catch {
    return { ok: false, error: `receipt file not found: ${filePath}` };
  }
  if (linkStat.isSymbolicLink()) {
    return { ok: false, error: `receipt file must not be a symlink: ${filePath}` };
  }
  if (!linkStat.isFile()) {
    return { ok: false, error: `receipt path is not a regular file: ${filePath}` };
  }

  let resolvedPath;
  try {
    resolvedPath = realpathSync(absPath);
  } catch {
    return { ok: false, error: `receipt file not found: ${filePath}` };
  }

  const opened = openRegularFileSafely(resolvedPath, MAX_RECEIPT_BYTES, linkStat);
  if (!opened.ok) {
    return { ok: false, error: `receipt file rejected: ${opened.error}` };
  }
  const { fd } = opened;
  const chunks = [];
  let totalBytes = 0;
  const buf = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
  try {
    while (true) {
      const n = readSync(fd, buf, 0, HASH_CHUNK_BYTES, null);
      if (n <= 0) break;
      totalBytes += n;
      if (totalBytes > MAX_RECEIPT_BYTES) {
        return { ok: false, error: `receipt file exceeds max size (${MAX_RECEIPT_BYTES} bytes)` };
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
  } finally {
    closeSync(fd);
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks, totalBytes).toString("utf8"));
  } catch (err) {
    return { ok: false, error: `invalid JSON receipt: ${err.message}` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "receipt root must be a JSON object" };
  }
  return { ok: true, resolvedPath, receipt: parsed };
}

export function canonicalizeJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalizeJson(item))).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(value[k])}`).join(",")}}`;
}

function validateHmacSecret(secret) {
  if (typeof secret !== "string") return false;
  const trimmed = secret.trim();
  return Buffer.byteLength(trimmed, "utf8") >= 16;
}

export function signReceiptPayload(receiptObj, secret, keyId = "default") {
  if (!validateHmacSecret(secret)) {
    throw new Error("HMAC secret must be a non-whitespace string of at least 16 bytes");
  }
  if (typeof keyId !== "string" || !keyId.trim() || INVISIBLE_OR_CONTROL_RE.test(keyId)) {
    throw new Error("keyId must be a clean non-empty string");
  }
  const unsigned = { ...receiptObj };
  delete unsigned.signature;
  const signingInput = canonicalizeJson({ keyId, payload: unsigned });
  const digest = createHmac("sha256", secret).update(signingInput).digest("hex");
  return {
    algorithm: "hmac-sha256",
    keyId,
    value: digest,
  };
}

export function verifyReceiptSignature(receiptObj, secret) {
  if (
    !receiptObj ||
    typeof receiptObj !== "object" ||
    !receiptObj.signature ||
    typeof receiptObj.signature !== "object"
  ) {
    return { ok: false, error: "missing-signature" };
  }
  const { algorithm, value, keyId = "default" } = receiptObj.signature;
  if (algorithm !== "hmac-sha256") {
    return { ok: false, error: `unsupported-signature-algorithm: ${String(algorithm || "")}` };
  }
  if (typeof value !== "string" || !SHA64_RE.test(value)) {
    return { ok: false, error: "malformed-signature-value" };
  }
  if (typeof keyId !== "string" || !keyId.trim() || INVISIBLE_OR_CONTROL_RE.test(keyId)) {
    return { ok: false, error: "malformed-signature-keyId" };
  }
  if (!validateHmacSecret(secret)) {
    return { ok: false, error: "invalid-hmac-secret" };
  }
  const unsigned = { ...receiptObj };
  delete unsigned.signature;
  const signingInput = canonicalizeJson({ keyId, payload: unsigned });
  const expected = createHmac("sha256", secret).update(signingInput).digest("hex");
  const actualBuf = Buffer.from(value, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, error: "signature-mismatch" };
  }
  return { ok: true };
}

function isCleanNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0 && !INVISIBLE_OR_CONTROL_RE.test(v);
}

function parseHttpUrl(raw) {
  if (!isCleanNonEmptyString(raw)) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeUrlEndpoint(parsed) {
  const host = parsed.hostname.replace(/\.+$/, "").toLowerCase();
  const isDefaultPort = !parsed.port || (parsed.protocol === "https:" && parsed.port === "443") || (parsed.protocol === "http:" && parsed.port === "80");
  const effectivePort = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:"
      ? 443
      : 80;
  return { host, effectivePort, isDefaultPort };
}

function urlsConflictWithProd(sandboxParsed, prodParsed) {
  const s = normalizeUrlEndpoint(sandboxParsed);
  const p = normalizeUrlEndpoint(prodParsed);
  if (s.host !== p.host) return false;
  if (s.isDefaultPort && p.isDefaultPort) return true;
  if (s.effectivePort === p.effectivePort) return true;
  return false;
}

export function parseIsoTimestamp(raw) {
  if (typeof raw !== "string") return null;
  const m = RFC3339_RE.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const checkDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }
  if (m[8] !== "Z") {
    const tzH = Number(m[10]);
    const tzM = Number(m[11]);
    if (tzH > 23 || tzM > 59) return null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeIdentity(v) {
  return String(v || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function normalizeSafeRelPath(raw) {
  const slashes = String(raw).replace(/\\/g, "/");
  if (
    slashes.includes("\0") ||
    INVISIBLE_OR_CONTROL_RE.test(slashes) ||
    isAbsolute(slashes) ||
    slashes.startsWith("/") ||
    slashes.startsWith("~")
  ) {
    return { ok: false, reason: "must be relative inside artifact root" };
  }
  if (slashes.split("/").includes("..")) {
    return { ok: false, reason: "path traversal rejected" };
  }
  const norm = posix.normalize(slashes);
  if (!norm || norm === "." || norm.startsWith("..") || norm.startsWith("/")) {
    return { ok: false, reason: "invalid normalized relative path" };
  }
  return { ok: true, value: norm };
}

function verifyArtifactFile({ label, entry, artifactRootReal, seenCasePaths, errors }) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    errors.push(`${label}: missing artifact object`);
    return null;
  }
  if (!isCleanNonEmptyString(entry.path)) {
    errors.push(`${label}: missing or unsafe path`);
    return null;
  }
  const norm = normalizeSafeRelPath(entry.path);
  if (!norm.ok) {
    errors.push(`${label}: ${norm.reason} (${entry.path})`);
    return null;
  }
  const caseKey = norm.value.toLowerCase();
  if (seenCasePaths && seenCasePaths.has(caseKey)) {
    errors.push(`${label}: duplicate or colliding artifact path (${entry.path})`);
    return null;
  }
  if (typeof entry.sha256 !== "string" || !SHA64_RE.test(entry.sha256)) {
    errors.push(`${label}: malformed sha256 digest`);
    return null;
  }

  const candidatePath = resolve(artifactRootReal, norm.value);
  const relCheck = relative(artifactRootReal, candidatePath);
  if (!relCheck || relCheck.startsWith("..") || isAbsolute(relCheck)) {
    errors.push(`${label}: resolved path escapes artifact root (${entry.path})`);
    return null;
  }

  const segments = relCheck.split(sep).filter(Boolean);
  let cursor = artifactRootReal;
  let leafStat = null;
  for (const seg of segments) {
    cursor = resolve(cursor, seg);
    let st;
    try {
      st = lstatSync(cursor);
    } catch {
      errors.push(`${label}: artifact file missing (${entry.path})`);
      return null;
    }
    if (st.isSymbolicLink()) {
      errors.push(`${label}: symlink rejected in artifact path (${entry.path})`);
      return null;
    }
    leafStat = st;
  }

  if (!leafStat || !leafStat.isFile()) {
    errors.push(`${label}: artifact is not a regular file (${entry.path})`);
    return null;
  }
  if (leafStat.size <= 0) {
    errors.push(`${label}: artifact file is empty (${entry.path})`);
    return null;
  }
  if (leafStat.size > MAX_ARTIFACT_BYTES) {
    errors.push(`${label}: artifact file exceeds max size (${MAX_ARTIFACT_BYTES} bytes)`);
    return null;
  }

  let actual;
  try {
    actual = computeFileSha256(candidatePath, {
      maxBytes: MAX_ARTIFACT_BYTES,
      expectedStat: leafStat,
    });
  } catch (err) {
    errors.push(`${label}: unreadable artifact (${err.message})`);
    return null;
  }

  if (actual.bytes <= 0) {
    errors.push(`${label}: artifact file has 0 bytes (${entry.path})`);
    return null;
  }
  if (entry.bytes !== undefined) {
    if (!Number.isInteger(entry.bytes) || entry.bytes !== actual.bytes) {
      errors.push(`${label}: declared bytes (${entry.bytes}) != actual bytes (${actual.bytes})`);
      return null;
    }
  }
  if (actual.sha256 !== entry.sha256) {
    errors.push(`${label}: sha256 mismatch (declared ${entry.sha256}, actual ${actual.sha256})`);
    return null;
  }

  if (seenCasePaths) seenCasePaths.add(caseKey);
  return {
    path: norm.value,
    caseKey,
    bytes: actual.bytes,
    sha256: actual.sha256,
    fileId: `${actual.dev}:${actual.ino}`,
  };
}

export function validateSandboxE2eReceipt({
  receiptPath,
  expectedSha,
  artifactRoot = null,
  maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS,
  nowMs = Date.now(),
  prodUrl = null,
  prodUrls = [],
  hmacSecret = null,
  requireSignature = false,
} = {}) {
  const errors = [];

  if (typeof expectedSha !== "string" || !SHA40_RE.test(expectedSha)) {
    return { ok: false, errors: [`malformed expectedSha: ${String(expectedSha || "<empty>")}`] };
  }
  if (!isCleanNonEmptyString(receiptPath)) {
    return { ok: false, errors: ["missing receiptPath"] };
  }
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0 || maxAgeSeconds > MAX_ALLOWED_AGE_SECONDS) {
    return {
      ok: false,
      errors: [`invalid maxAgeSeconds: ${String(maxAgeSeconds)} (must be 1..${MAX_ALLOWED_AGE_SECONDS})`],
    };
  }

  const readRes = readJsonFileSafely(receiptPath);
  if (!readRes.ok) {
    return { ok: false, errors: [readRes.error] };
  }
  const { resolvedPath: resolvedReceipt, receipt } = readRes;

  if (!ACCEPTED_SCHEMAS.has(receipt.schema)) {
    errors.push(
      `schema-mismatch: expected one of [${[...ACCEPTED_SCHEMAS].join(", ")}], got ${String(receipt.schema || "<empty>")}`,
    );
  }
  if (typeof receipt.candidateSha !== "string" || !SHA40_RE.test(receipt.candidateSha)) {
    errors.push(`malformed candidateSha: ${String(receipt.candidateSha || "<empty>")}`);
  } else if (receipt.candidateSha !== expectedSha) {
    errors.push(`candidateSha-mismatch: receipt ${receipt.candidateSha} != expected ${expectedSha}`);
  }

  const allProdUrls = [];
  if (prodUrl) allProdUrls.push(prodUrl);
  if (Array.isArray(prodUrls)) {
    for (const u of prodUrls) {
      if (u) allProdUrls.push(u);
    }
  }

  const sandbox = receipt.sandbox;
  let verifiedAtMs = null;
  if (!sandbox || typeof sandbox !== "object" || Array.isArray(sandbox)) {
    errors.push("missing sandbox section");
  } else {
    const parsedSandboxUrl = parseHttpUrl(sandbox.url);
    const parsedVersionUrl = parseHttpUrl(sandbox.versionEndpoint);
    if (!parsedSandboxUrl) errors.push("sandbox.url must be a valid credential-free http(s) URL");
    if (!parsedVersionUrl) errors.push("sandbox.versionEndpoint must be a valid credential-free http(s) URL");
    if (parsedSandboxUrl && parsedVersionUrl) {
      const sNorm = normalizeUrlEndpoint(parsedSandboxUrl);
      const vNorm = normalizeUrlEndpoint(parsedVersionUrl);
      if (
        parsedSandboxUrl.protocol !== parsedVersionUrl.protocol ||
        sNorm.host !== vNorm.host ||
        sNorm.effectivePort !== vNorm.effectivePort
      ) {
        errors.push(
          `sandbox.versionEndpoint origin (${parsedVersionUrl.origin}) must match sandbox.url origin (${parsedSandboxUrl.origin})`,
        );
      }
    }
    for (const pUrl of allProdUrls) {
      const parsedProd = parseHttpUrl(pUrl);
      if (!parsedProd) {
        errors.push(`invalid prodUrl guard: ${pUrl}`);
      } else if (parsedSandboxUrl && urlsConflictWithProd(parsedSandboxUrl, parsedProd)) {
        errors.push(
          `sandbox.url (${parsedSandboxUrl.origin}) must not target production host/origin (${parsedProd.origin})`,
        );
      }
    }
    if (typeof sandbox.observedSha !== "string" || !SHA40_RE.test(sandbox.observedSha)) {
      errors.push(`malformed sandbox.observedSha: ${String(sandbox.observedSha || "<empty>")}`);
    } else if (sandbox.observedSha !== expectedSha) {
      errors.push(
        `sandbox-version-readback-mismatch: observed ${sandbox.observedSha} != expected ${expectedSha}`,
      );
    }
    verifiedAtMs = parseIsoTimestamp(sandbox.verifiedAt);
    if (verifiedAtMs === null) {
      errors.push("sandbox.verifiedAt must be a valid RFC 3339 timestamp with timezone");
    } else if (verifiedAtMs > nowMs + MAX_FUTURE_SKEW_MS) {
      errors.push("sandbox.verifiedAt is in the future");
    } else if (nowMs - verifiedAtMs > maxAgeSeconds * 1000) {
      errors.push(`sandbox.verifiedAt is stale (> ${maxAgeSeconds}s old)`);
    }
    if (!isCleanNonEmptyString(sandbox.testAccount)) {
      errors.push("sandbox.testAccount must be a clean non-empty disposable/non-prod test account identifier");
    }
  }

  const generatedAtMs = parseIsoTimestamp(receipt.generatedAt);
  if (generatedAtMs === null) {
    errors.push("generatedAt must be a valid RFC 3339 timestamp with timezone");
  } else if (generatedAtMs > nowMs + MAX_FUTURE_SKEW_MS) {
    errors.push("generatedAt is in the future");
  } else if (nowMs - generatedAtMs > maxAgeSeconds * 1000) {
    errors.push(`generatedAt is stale (> ${maxAgeSeconds}s old)`);
  }
  if (verifiedAtMs !== null && generatedAtMs !== null && verifiedAtMs > generatedAtMs + MAX_FUTURE_SKEW_MS) {
    errors.push("sandbox.verifiedAt cannot be significantly after generatedAt");
  }

  const actors = receipt.actors;
  if (!actors || typeof actors !== "object" || Array.isArray(actors)) {
    errors.push("missing actors section");
  } else {
    if (!isCleanNonEmptyString(actors.authorId)) {
      errors.push("actors.authorId must be a clean non-empty string");
    }
    if (!isCleanNonEmptyString(actors.verifierId)) {
      errors.push("actors.verifierId must be a clean non-empty string");
    }
    if (!isCleanNonEmptyString(actors.verifierRunId)) {
      errors.push("actors.verifierRunId must be a clean non-empty string");
    }
    if (actors.authorRunId !== undefined && !isCleanNonEmptyString(actors.authorRunId)) {
      errors.push("actors.authorRunId must be a clean non-empty string when provided");
    }
    if (isCleanNonEmptyString(actors.authorId) && isCleanNonEmptyString(actors.verifierId)) {
      if (normalizeIdentity(actors.authorId) === normalizeIdentity(actors.verifierId)) {
        errors.push(
          `verifier-not-independent: verifierId (${actors.verifierId}) matches authorId (${actors.authorId})`,
        );
      }
    }
    if (isCleanNonEmptyString(actors.authorRunId) && isCleanNonEmptyString(actors.verifierRunId)) {
      if (normalizeIdentity(actors.authorRunId) === normalizeIdentity(actors.verifierRunId)) {
        errors.push("verifier-run-not-independent: verifierRunId matches authorRunId");
      }
    }
  }

  const telemetry = receipt.telemetry;
  if (!telemetry || typeof telemetry !== "object" || Array.isArray(telemetry)) {
    errors.push("missing telemetry section");
  } else {
    for (const field of ["consoleErrors", "uncaughtPageErrors", "http5xx", "failedApiRequests"]) {
      const value = telemetry[field];
      if (!Number.isInteger(value) || value !== 0) {
        errors.push(`telemetry.${field} must be integer 0 (got ${JSON.stringify(value)})`);
      }
    }
  }

  let artifactRootReal = null;
  try {
    artifactRootReal = realpathSync(artifactRoot ? resolve(artifactRoot) : dirname(resolvedReceipt));
  } catch {
    errors.push(`artifactRoot not found: ${String(artifactRoot)}`);
  }

  const verifiedScreenshots = new Map();
  const seenCasePaths = new Set();
  const seenFileIds = new Set();
  let verifiedVideo = null;
  const artifacts = receipt.artifacts;
  if (!artifacts || typeof artifacts !== "object" || Array.isArray(artifacts)) {
    errors.push("missing artifacts section");
  } else if (artifactRootReal) {
    verifiedVideo = verifyArtifactFile({
      label: "artifacts.video",
      entry: artifacts.video,
      artifactRootReal,
      seenCasePaths,
      errors,
    });
    if (verifiedVideo) {
      seenFileIds.add(verifiedVideo.fileId);
    }

    if (!Array.isArray(artifacts.screenshots) || artifacts.screenshots.length < 1) {
      errors.push("artifacts.screenshots must contain at least 1 screenshot");
    } else if (artifacts.screenshots.length > MAX_SCREENSHOTS) {
      errors.push(`artifacts.screenshots exceeds max count (${MAX_SCREENSHOTS})`);
    } else {
      for (let i = 0; i < artifacts.screenshots.length; i += 1) {
        const sc = artifacts.screenshots[i];
        if (!sc || typeof sc !== "object" || !isCleanNonEmptyString(sc.flow)) {
          errors.push(`artifacts.screenshots[${i}]: missing clean flow name`);
        }
        const verified = verifyArtifactFile({
          label: `artifacts.screenshots[${i}]`,
          entry: sc,
          artifactRootReal,
          seenCasePaths,
          errors,
        });
        if (verified) {
          if (seenFileIds.has(verified.fileId)) {
            errors.push(
              `artifacts.screenshots[${i}]: screenshot shares inode/hardlink with another artifact (${verified.path})`,
            );
            continue;
          }
          if (verifiedVideo && verified.sha256 === verifiedVideo.sha256) {
            errors.push(
              `artifacts.screenshots[${i}]: screenshot bytes must not duplicate video content (${verified.path})`,
            );
            continue;
          }
          seenFileIds.add(verified.fileId);
          verifiedScreenshots.set(verified.path, {
            ...verified,
            flow: isCleanNonEmptyString(sc.flow) ? sc.flow.trim() : "",
          });
        }
      }
    }
  }

  if (!Array.isArray(receipt.flows) || receipt.flows.length < 1) {
    errors.push("flows must contain at least 1 verified flow");
  } else if (receipt.flows.length > MAX_FLOWS) {
    errors.push(`flows exceeds max count (${MAX_FLOWS})`);
  } else {
    const seenFlowNames = new Set();
    for (let i = 0; i < receipt.flows.length; i += 1) {
      const flow = receipt.flows[i];
      if (!flow || typeof flow !== "object" || Array.isArray(flow)) {
        errors.push(`flows[${i}]: must be an object`);
        continue;
      }
      if (!isCleanNonEmptyString(flow.name)) {
        errors.push(`flows[${i}]: missing clean name`);
      } else {
        const normFlow = normalizeIdentity(flow.name);
        if (seenFlowNames.has(normFlow)) {
          errors.push(`flows[${i}] (${flow.name}): duplicate flow name`);
        }
        seenFlowNames.add(normFlow);
      }
      if (flow.status !== "pass") {
        errors.push(
          `flows[${i}] (${flow.name || "unnamed"}): status must be "pass" (got ${JSON.stringify(flow.status)})`,
        );
      }
      if (!isCleanNonEmptyString(flow.screenshot)) {
        errors.push(`flows[${i}] (${flow.name || "unnamed"}): missing screenshot reference`);
      } else {
        const normRef = normalizeSafeRelPath(flow.screenshot);
        const matchedSc = normRef.ok ? verifiedScreenshots.get(normRef.value) : null;
        if (!matchedSc) {
          errors.push(
            `flows[${i}] (${flow.name || "unnamed"}): screenshot "${flow.screenshot}" not found in verified artifacts.screenshots`,
          );
        } else if (
          isCleanNonEmptyString(flow.name) &&
          normalizeIdentity(matchedSc.flow) !== normalizeIdentity(flow.name)
        ) {
          errors.push(
            `flows[${i}] (${flow.name}): screenshot "${flow.screenshot}" belongs to flow "${matchedSc.flow}"`,
          );
        }
      }
    }
  }

  if (receipt.qaValidation !== undefined) {
    const qv = receipt.qaValidation;
    if (!qv || typeof qv !== "object" || qv.status !== "PASS" || qv.exitCode !== 0) {
      errors.push("qaValidation present but not PASS/exitCode=0");
    }
  }

  let signatureVerified = false;
  const sigConfigured = requireSignature || (hmacSecret !== null && hmacSecret !== undefined);
  if (sigConfigured) {
    if (!validateHmacSecret(hmacSecret)) {
      errors.push("signature required but no valid HMAC secret configured");
    } else {
      const sigRes = verifyReceiptSignature(receipt, hmacSecret);
      if (!sigRes.ok) {
        errors.push(`signature-verification-failed: ${sigRes.error}`);
      } else {
        signatureVerified = true;
      }
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      candidateSha: expectedSha,
      errors,
    };
  }

  return {
    ok: true,
    schema: receipt.schema,
    candidateSha: receipt.candidateSha,
    sandboxUrl: receipt.sandbox.url,
    authorId: receipt.actors.authorId,
    verifierId: receipt.actors.verifierId,
    verifierRunId: receipt.actors.verifierRunId,
    flowsPassed: receipt.flows.length,
    screenshotsVerified: verifiedScreenshots.size,
    videoBytes: verifiedVideo ? verifiedVideo.bytes : 0,
    signed: signatureVerified,
    errors: [],
  };
}

export function parseCliArgs(argv) {
  const opts = {
    receiptPath: "",
    expectedSha: "",
    artifactRoot: null,
    maxAgeSeconds: DEFAULT_MAX_AGE_SECONDS,
    prodUrls: [],
    hmacSecretEnv: null,
    requireSignature: false,
    json: false,
    sign: false,
    keyId: "default",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--receipt") {
      if (i + 1 >= argv.length) throw new Error("--receipt requires a value");
      opts.receiptPath = argv[++i];
    } else if (arg === "--expected-sha" || arg === "--sha") {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      opts.expectedSha = argv[++i];
    } else if (arg === "--artifact-root") {
      if (i + 1 >= argv.length) throw new Error("--artifact-root requires a value");
      opts.artifactRoot = argv[++i];
    } else if (arg === "--max-age-seconds") {
      if (i + 1 >= argv.length) throw new Error("--max-age-seconds requires a value");
      opts.maxAgeSeconds = Number(argv[++i]);
    } else if (arg === "--prod-url") {
      if (i + 1 >= argv.length) throw new Error("--prod-url requires a value");
      opts.prodUrls.push(argv[++i]);
    } else if (arg === "--hmac-secret-env") {
      if (i + 1 >= argv.length) throw new Error("--hmac-secret-env requires a value");
      opts.hmacSecretEnv = argv[++i];
      opts.requireSignature = true;
    } else if (arg === "--require-signature") {
      opts.requireSignature = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--sign") {
      opts.sign = true;
    } else if (arg === "--key-id") {
      if (i + 1 >= argv.length) throw new Error("--key-id requires a value");
      opts.keyId = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`RECEIPT_FAIL reason=${err.message}\n`);
    return 78;
  }

  if (opts.help) {
    process.stdout.write(
      "Usage: validate-sandbox-e2e-receipt.mjs --receipt <path> --expected-sha <40-hex> [--artifact-root <dir>] [--max-age-seconds <n>] [--prod-url <url>]... [--hmac-secret-env <VAR>] [--require-signature] [--json]\n",
    );
    return 0;
  }

  const hmacSecret = opts.hmacSecretEnv !== null ? process.env[opts.hmacSecretEnv] || "" : null;

  if (opts.sign) {
    try {
      const readRes = readJsonFileSafely(opts.receiptPath);
      if (!readRes.ok) throw new Error(readRes.error);
      const obj = readRes.receipt;
      obj.signature = signReceiptPayload(obj, hmacSecret, opts.keyId);
      process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
      return 0;
    } catch (err) {
      process.stderr.write(`RECEIPT_SIGN_FAIL reason=${err.message}\n`);
      return 78;
    }
  }

  const res = validateSandboxE2eReceipt({
    receiptPath: opts.receiptPath,
    expectedSha: opts.expectedSha,
    artifactRoot: opts.artifactRoot,
    maxAgeSeconds: opts.maxAgeSeconds,
    prodUrls: opts.prodUrls,
    hmacSecret,
    requireSignature: opts.requireSignature,
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } else if (res.ok) {
    process.stdout.write(
      `RECEIPT_PASS sha=${res.candidateSha} verifier=${res.verifierId} flows=${res.flowsPassed} screenshots=${res.screenshotsVerified} videoBytes=${res.videoBytes} signed=${res.signed}\n`,
    );
  } else {
    for (const err of res.errors) {
      process.stderr.write(`RECEIPT_FAIL reason=${err}\n`);
    }
  }

  return res.ok ? 0 : 78;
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
