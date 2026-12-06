import { createPublicKey, verify, type KeyObject } from "crypto";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface SigningMessageInput {
  merkleRoot: string;
  requestId: string;
  timestamp: string;
}

/** Canonical byte payload signed by Ed25519 signers and verified by the server. */
export function buildSigningMessage(input: SigningMessageInput): Buffer {
  return Buffer.from(`${input.merkleRoot}:${input.requestId}:${input.timestamp}`, "utf8");
}

export function parseEd25519PublicKey(publicKeyBase64: string): KeyObject {
  const trimmed = publicKeyBase64.trim();
  const raw = Buffer.from(trimmed, "base64");
  if (raw.length !== 32 || raw.toString("base64") !== trimmed) {
    throw new Error("Public key must be a 32-byte base64-encoded Ed25519 key");
  }
  const spki = Buffer.concat([ED25519_SPKI_PREFIX, raw]);
  return createPublicKey({ key: spki, format: "der", type: "spki" });
}

export function normalizeEd25519PublicKey(publicKeyBase64: string): string {
  const key = parseEd25519PublicKey(publicKeyBase64);
  const spki = key.export({ format: "der", type: "spki" }) as Buffer;
  return spki.subarray(ED25519_SPKI_PREFIX.length).toString("base64");
}

export function verifyEd25519Signature(
  publicKeyBase64: string,
  message: Buffer,
  signatureBase64: string
): boolean {
  try {
    const key = parseEd25519PublicKey(publicKeyBase64);
    const sigTrimmed = signatureBase64.trim();
    const sig = Buffer.from(sigTrimmed, "base64");
    if (sig.length !== 64 || sig.toString("base64") !== sigTrimmed) return false;
    return verify(null, message, key, sig);
  } catch {
    return false;
  }
}
