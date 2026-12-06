import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { appendAudit } from "@/lib/audit/append";
import { requirePermission } from "@/lib/auth/session";
import { resolveGenesisFileHash, verifyAuditChain } from "@/lib/crypto/hash-chain";
import { computeDocumentStatus } from "@/lib/lifecycle";
import type { AuditLogEntryData } from "@/lib/types";

export const dynamic = "force-dynamic";

export const GET = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:read");

  const doc = await db.document.findFirst({
    where: { id: params.id, organizationId: user.organizationId }, // tenant isolation
    include: { _count: { select: { merkleBlocks: true } } },
  });
  if (!doc) throw new ApiError(404, "NOT_FOUND", "Document not found");

  await appendAudit(doc.id, user.userId, "VIEW", {});

  const [entries, versions] = await Promise.all([
    db.auditLogEntry.findMany({
      where: { documentId: doc.id },
      orderBy: { seq: "asc" },
      include: { actor: { select: { email: true } } },
    }),
    db.documentVersion.findMany({
      where: { documentId: doc.id },
      orderBy: { versionNumber: "desc" },
      select: { id: true, versionNumber: true, rootHash: true, leafCount: true, createdAt: true },
    }),
  ]);
  const chain = verifyAuditChain(
    entries as unknown as AuditLogEntryData[],
    doc.id,
    resolveGenesisFileHash(doc.fileHash, doc.metadata)
  );

  return ok({
    document: {
      id: doc.id, title: doc.title, fileHash: doc.fileHash, merkleRoot: doc.merkleRoot,
      fileSize: doc.fileSize, mimeType: doc.mimeType, isPublic: doc.isPublic,
      status: doc.status, expiresAt: doc.expiresAt, revokedAt: doc.revokedAt,
      blockCount: doc._count.merkleBlocks, createdAt: doc.createdAt,
    },
    chain,
    versions,
    auditLog: entries.map((e) => ({
      seq: e.seq, actionType: e.actionType, actorEmail: e.actor?.email ?? null,
      timestamp: e.timestamp, previousHash: e.previousHash, currentHash: e.currentHash, payload: e.payloadData,
    })),
  });
});

export const PATCH = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:upload");
  const body = await readJson(req);

  const doc = await db.document.findFirst({
    where: { id: params.id, organizationId: user.organizationId },
    select: { id: true, isPublic: true, expiresAt: true, revokedAt: true, organization: { select: { expiringWindowDays: true } } },
  });
  if (!doc) throw new ApiError(404, "NOT_FOUND", "Document not found");

  let nextIsPublic = doc.isPublic;
  if (body.isPublic !== undefined) {
    if (typeof body.isPublic !== "boolean") throw new ApiError(400, "BAD_REQUEST", "isPublic must be a boolean");
    nextIsPublic = body.isPublic;
  }

  let nextExpiresAt = doc.expiresAt;
  if (body.expiresAt !== undefined) {
    if (body.expiresAt === null || body.expiresAt === "") {
      nextExpiresAt = null;
    } else if (typeof body.expiresAt === "string") {
      const parsed = new Date(body.expiresAt);
      if (Number.isNaN(parsed.getTime())) throw new ApiError(400, "BAD_REQUEST", "Invalid expiresAt date");
      nextExpiresAt = parsed;
    } else {
      throw new ApiError(400, "BAD_REQUEST", "Invalid expiresAt");
    }
  }

  let nextRevokedAt = doc.revokedAt;
  if (body.revoked !== undefined) {
    if (typeof body.revoked !== "boolean") throw new ApiError(400, "BAD_REQUEST", "revoked must be a boolean");
    nextRevokedAt = body.revoked ? new Date() : null;
  }

  const nextStatus = computeDocumentStatus(
    { expiresAt: nextExpiresAt, revokedAt: nextRevokedAt },
    doc.organization.expiringWindowDays
  );

  const updated = await db.document.update({
    where: { id: doc.id },
    data: {
      isPublic: nextIsPublic,
      expiresAt: nextExpiresAt,
      revokedAt: nextRevokedAt,
      status: nextStatus,
    },
    select: { isPublic: true, status: true, expiresAt: true, revokedAt: true },
  });

  return ok(updated);
});