import { createPrivateKey, createPublicKey, sign, type KeyObject } from "crypto";
import { ApiError } from "./api";
import { db } from "./db";
import {
  buildMerkleTreeFromLeaves,
  generateMerkleProof,
  hashLeaf,
  sha256,
  verifyMerkleProof,
} from "./crypto/merkle";
import { verifyEd25519Signature } from "./crypto/signing";

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface TransparencyEntry {
  docIdHash: string;
  seq: number;
  headHash: string;
  timestamp: string;
}

export function parseServerEd25519PrivateKey(base64Key: string): {
  privateKey: KeyObject;
  publicKeyBase64: string;
} {
  const raw = Buffer.from(base64Key.trim(), "base64");
  const pkcs8 =
    raw.length === 32
      ? Buffer.concat([PKCS8_ED25519_PREFIX, raw])
      : raw.length === 48
        ? raw
        : null;
  if (!pkcs8) {
    throw new Error("TRANSPARENCY_PRIVATE_KEY must be a base64 Ed25519 key (32-byte seed or 48-byte PKCS#8)");
  }
  const privateKey = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }) as Buffer;
  const publicKeyBase64 = spki.subarray(SPKI_ED25519_PREFIX.length).toString("base64");
  return { privateKey, publicKeyBase64 };
}

export function buildCheckpointMessage(input: {
  day: string;
  merkleRoot: string;
  entryCount: number;
}): Buffer {
  return Buffer.from(`vault-checkpoint:v1:${input.day}:${input.merkleRoot}:${input.entryCount}`, "utf8");
}

export function checkpointLeafHash(entry: Pick<TransparencyEntry, "docIdHash" | "seq" | "headHash">): string {
  return hashLeaf(Buffer.from(`${entry.docIdHash}:${entry.seq}:${entry.headHash}`, "utf8"));
}

export function computeCheckpointTree(entries: Pick<TransparencyEntry, "docIdHash" | "seq" | "headHash">[]) {
  const leaves =
    entries.length > 0 ? entries.map(checkpointLeafHash) : [hashLeaf(Buffer.alloc(0))];
  return buildMerkleTreeFromLeaves(leaves);
}

export function verifyCheckpointSignature(cp: {
  day: string;
  merkleRoot: string;
  entryCount: number;
  signature: string;
  publicKey: string;
}): boolean {
  return verifyEd25519Signature(cp.publicKey, buildCheckpointMessage(cp), cp.signature);
}

/** Lists recent chain-head anchors using docId-hash only (never document titles or raw IDs). */
export async function listRecentChainHeads(limit = 50): Promise<TransparencyEntry[]> {
  const rows = await db.auditLogEntry.findMany({
    distinct: ["documentId"],
    orderBy: [{ timestamp: "desc" }, { seq: "desc" }],
    take: limit,
    select: { documentId: true, seq: true, currentHash: true, timestamp: true },
  });

  return rows.map((r) => ({
    docIdHash: sha256(r.documentId),
    seq: r.seq,
    headHash: r.currentHash,
    timestamp: r.timestamp.toISOString(),
  }));
}

export async function createDailyCheckpoint(opts?: { day?: string; privateKeyBase64?: string }) {
  const keyStr = opts?.privateKeyBase64?.trim() || process.env.TRANSPARENCY_PRIVATE_KEY?.trim();
  if (!keyStr) {
    throw new ApiError(503, "TRANSPARENCY_KEY_MISSING", "TRANSPARENCY_PRIVATE_KEY is not configured");
  }
  const { privateKey, publicKeyBase64 } = parseServerEd25519PrivateKey(keyStr);
  const day = opts?.day ?? new Date().toISOString().slice(0, 10);

  const heads = await listRecentChainHeads(5000);
  const entries = [...heads].sort((a, b) => a.docIdHash.localeCompare(b.docIdHash));
  const tree = computeCheckpointTree(entries);
  const msg = buildCheckpointMessage({ day, merkleRoot: tree.root, entryCount: entries.length });
  const signature = sign(null, msg, privateKey).toString("base64");

  return db.transparencyCheckpoint.upsert({
    where: { day },
    update: {
      merkleRoot: tree.root,
      entryCount: entries.length,
      entries: entries as unknown as object,
      signature,
      publicKey: publicKeyBase64,
    },
    create: {
      day,
      merkleRoot: tree.root,
      entryCount: entries.length,
      entries: entries as unknown as object,
      signature,
      publicKey: publicKeyBase64,
    },
  });
}

export async function verifyAnchorInLatestCheckpoint(input: {
  docIdHash: string;
  seq?: number;
  headHash?: string;
}) {
  const cp = await db.transparencyCheckpoint.findFirst({ orderBy: { day: "desc" } });
  if (!cp) throw new ApiError(404, "NOT_FOUND", "No transparency checkpoints published yet");

  const entries = (Array.isArray(cp.entries) ? cp.entries : []) as unknown as TransparencyEntry[];
  const idx = entries.findIndex((e) => {
    if (e.docIdHash !== input.docIdHash) return false;
    if (input.seq !== undefined && e.seq !== input.seq) return false;
    if (input.headHash !== undefined && e.headHash !== input.headHash) return false;
    return true;
  });

  const signatureValid = verifyCheckpointSignature(cp);
  if (idx === -1) {
    return {
      included: false,
      proofValid: false,
      signatureValid,
      entry: null,
      proof: [],
      checkpoint: {
        day: cp.day,
        merkleRoot: cp.merkleRoot,
        entryCount: cp.entryCount,
        publicKey: cp.publicKey,
        signature: cp.signature,
      },
    };
  }

  const tree = computeCheckpointTree(entries);
  const proof = generateMerkleProof(idx, tree.levels);
  const leafHash = checkpointLeafHash(entries[idx]);
  const proofValid = verifyMerkleProof(leafHash, proof, cp.merkleRoot);

  return {
    included: true,
    proofValid,
    signatureValid,
    entry: entries[idx],
    leafHash,
    proof,
    checkpoint: {
      day: cp.day,
      merkleRoot: cp.merkleRoot,
      entryCount: cp.entryCount,
      publicKey: cp.publicKey,
      signature: cp.signature,
    },
  };
}
