import { findSupersededVersion } from "./versioning";
import { ApiError } from "./api";
import { db } from "./db";
import { buildMerkleTreeFromLeaves, CHUNK_SIZE, sha256 } from "./crypto/merkle";
import { buildSigningMessage, verifyEd25519Signature } from "./crypto/signing";
import { evaluateVerificationAlertRules } from "./alerts";
import { emitOrgEvent } from "./events-bus";
import { checkAndRecordVerificationUsage } from "./usage";

const HEX64 = /^[0-9a-f]{64}$/;
const DEFAULT_MAX_BATCH = 20;

export function getMaxVerifyBatch(): number {
  const n = Number(process.env.MAX_VERIFY_BATCH);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_BATCH;
}

/** The server derives the root itself from the leaves, so a client cannot claim a root it didn't compute. */
export function rootFromLeaves(leaves: string[]): string {
  return buildMerkleTreeFromLeaves(leaves).root;
}

export function parseHashes(body: Record<string, unknown>) {
  const fileHash = typeof body.fileHash === "string" ? body.fileHash.toLowerCase() : "";
  const leaves = Array.isArray(body.leaves) ? body.leaves : [];
  if (!HEX64.test(fileHash) || leaves.length < 1 || leaves.length > 4096 || !leaves.every((l) => typeof l === "string" && HEX64.test(l.toLowerCase()))) {
    throw new ApiError(400, "BAD_REQUEST", "fileHash and leaves (1 to 4096 SHA-256 hex strings) are required");
  }
  let fileSize: number | undefined;
  if (body.fileSize !== undefined) {
    if (typeof body.fileSize !== "number" || !Number.isInteger(body.fileSize) || body.fileSize < 0) {
      throw new ApiError(400, "BAD_REQUEST", "fileSize must be a non-negative integer");
    }
    const expectedLeaves = body.fileSize === 0 ? 1 : Math.ceil(body.fileSize / CHUNK_SIZE);
    if (expectedLeaves !== leaves.length) {
      throw new ApiError(400, "BAD_REQUEST", "fileSize does not match leaf count");
    }
    fileSize = body.fileSize;
  }
  const documentId = typeof body.documentId === "string" && body.documentId.trim() ? body.documentId.trim().slice(0, 64) : undefined;
  return { fileHash, leaves: (leaves as string[]).map((l) => l.toLowerCase()), documentId, fileSize };
}

async function locateTampering(leaves: string[], documentId?: string) {
  let id = documentId;
  if (!id) {
    const rows = await db.merkleBlock.findMany({ where: { blockHash: { in: leaves } }, select: { documentId: true } });
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.documentId, (counts.get(r.documentId) ?? 0) + 1);
    id = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  if (!id) return null;

  const doc = await db.document.findUnique({
    where: { id },
    select: { id: true, organizationId: true, title: true, merkleBlocks: { orderBy: { blockIndex: "asc" } } },
  });
  if (!doc) return null;

  const stored = doc.merkleBlocks;
  const tamperedBlocks = [];
  for (let i = 0; i < Math.max(stored.length, leaves.length); i++) {
    if (stored[i]?.blockHash !== leaves[i]) {
      tamperedBlocks.push({
        index: i,
        byteStart: stored[i]?.chunkOffset ?? null,
        byteEnd: stored[i] ? stored[i].chunkOffset + stored[i].chunkSize : null,
      });
    }
  }
  return { id: doc.id, organizationId: doc.organizationId, title: doc.title, storedBlocks: stored.length, candidateBlocks: leaves.length, tamperedBlocks };
}

export async function verifyHashes(input: { fileHash: string; leaves: string[]; documentId?: string; ip: string }) {
  const merkleRoot = rootFromLeaves(input.leaves);
  const computed = { fileHash: input.fileHash, merkleRoot, blocks: input.leaves.length };

  const match = await db.document.findFirst({
    where: { merkleRoot, fileHash: input.fileHash },
    select: { id: true, organizationId: true, title: true, status: true, expiresAt: true, createdAt: true },
  });
  const old = match ? null : await findSupersededVersion(merkleRoot);
  const closest = match || old ? null : await locateTampering(input.leaves, input.documentId);
  const ipHash = sha256(`${process.env.JWT_ACCESS_SECRET ?? ""}:${input.ip}`);

  const orgIdForQuota = match?.organizationId ?? closest?.organizationId ?? null;
  if (orgIdForQuota) {
    await checkAndRecordVerificationUsage(orgIdForQuota, 1);
  }

  await db.verificationAttempt.create({
    data: {
      documentId: match?.id ?? closest?.id ?? null,
      isAuthentic: !!match,
      fileHash: input.fileHash,
      merkleRoot,
      ipAddressHash: ipHash,
    },
  });

  if (match) {
    emitOrgEvent(match.organizationId, "verification", {
      authentic: true,
      documentId: match.id,
      title: match.title,
      status: match.status,
    });
    const signatures = await loadVerifiedSignatures(match.id, merkleRoot);
    return {
      authentic: true,
      state: "current" as const,
      versionNumber: null,
      currentVersionNumber: null,
      document: { title: match.title, registeredAt: match.createdAt, status: match.status, expiresAt: match.expiresAt },
      signatures,
      computed,
    };
  }
  if (old) {
    const signatures = await loadVerifiedSignatures(old.documentId, merkleRoot);
    return {
      authentic: true,
      state: "superseded" as const,
      versionNumber: old.versionNumber,
      currentVersionNumber: old.currentVersionNumber,
      document: { title: old.documentTitle, registeredAt: null, status: null, expiresAt: null },
      signatures,
      computed,
    };
  }

  if (closest?.organizationId) {
    emitOrgEvent(closest.organizationId, "verification", {
      authentic: false,
      documentId: closest.id,
      title: closest.title,
      tamperedBlocks: closest.tamperedBlocks.length,
    });
    await evaluateVerificationAlertRules({
      organizationId: closest.organizationId,
      ipHash,
      documentId: closest.id,
    });
  }

  const publicClosest = closest
    ? {
        id: closest.id,
        title: closest.title,
        storedBlocks: closest.storedBlocks,
        candidateBlocks: closest.candidateBlocks,
        tamperedBlocks: closest.tamperedBlocks,
      }
    : null;
  return { authentic: false, state: "unrecognized" as const, closestMatch: publicClosest, computed };
}

async function loadVerifiedSignatures(documentId: string, merkleRoot: string) {
  const requests = await db.signingRequest.findMany({
    where: { documentId, merkleRoot },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      merkleRoot: true,
      status: true,
      slots: {
        where: { status: "SIGNED" },
        orderBy: { order: "asc" },
        select: {
          id: true,
          signature: true,
          signedAt: true,
          signer: { select: { email: true } },
          userKey: { select: { publicKey: true } },
        },
      },
    },
  });

  const out: {
    requestId: string;
    requestStatus: string;
    signerEmail: string;
    signedAt: string;
    publicKey: string | null;
    valid: boolean;
  }[] = [];

  for (const r of requests) {
    for (const s of r.slots) {
      if (!s.signature || !s.signedAt) continue;
      const timestamp = s.signedAt.toISOString();
      const valid = s.userKey?.publicKey
        ? verifyEd25519Signature(
            s.userKey.publicKey,
            buildSigningMessage({ merkleRoot: r.merkleRoot, requestId: r.id, timestamp }),
            s.signature
          )
        : false;
      out.push({
        requestId: r.id,
        requestStatus: r.status,
        signerEmail: s.signer.email,
        signedAt: timestamp,
        publicKey: s.userKey?.publicKey ?? null,
        valid,
      });
    }
  }
  return out;
}