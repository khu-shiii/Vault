#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createHash, createPublicKey, verify } from "node:crypto";

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

function sha256Hex(str) {
  return createHash("sha256").update(str, "utf8").digest("hex");
}

function verifyEd25519(publicKeyBase64, messageBuf, signatureBase64) {
  const raw = Buffer.from(publicKeyBase64.trim(), "base64");
  const der = raw.length === 32 ? Buffer.concat([SPKI_ED25519_PREFIX, raw]) : raw;
  const key = createPublicKey({ key: der, format: "der", type: "spki" });
  return verify(null, messageBuf, key, Buffer.from(signatureBase64.trim(), "base64"));
}

const filePath = process.argv[2];
if (!filePath) {
  console.error("Usage: node scripts/verify-compliance-bundle.mjs <bundle.json>");
  process.exit(2);
}

const bundle = JSON.parse(readFileSync(filePath, "utf8"));
const computedHash = sha256Hex(canonicalJson(bundle.payload));
const manifestMatch = computedHash === bundle.manifestHash;
const signatureValid = verifyEd25519(
  bundle.publicKey,
  Buffer.from(bundle.manifestHash, "utf8"),
  bundle.signature
);

console.log(JSON.stringify({
  manifestMatch,
  signatureValid,
  valid: manifestMatch && signatureValid,
  computedManifestHash: computedHash,
  expectedManifestHash: bundle.manifestHash,
  organization: bundle.payload?.organization?.name ?? null,
  documents: bundle.payload?.documents?.length ?? 0,
  auditEntries: bundle.payload?.auditEntries?.length ?? 0,
}, null, 2));

if (!manifestMatch || !signatureValid) {
  process.exit(1);
}
