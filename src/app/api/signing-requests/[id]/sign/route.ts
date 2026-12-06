import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { appendAudit } from "@/lib/audit/append";
import { requirePermission } from "@/lib/auth/session";
import { buildSigningMessage, verifyEd25519Signature } from "@/lib/crypto/signing";
import {
  expireStaleSigningRequests,
  serializeSigningRequest,
  SIGNING_REQUEST_INCLUDE,
} from "@/lib/signing-requests";
import { notifyOrganization } from "@/lib/notifications";

const MAX_FUTURE_SKEW_MS = 5 * 60_000;
const MAX_PAST_SKEW_MS = 15 * 60_000;

export const POST = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:read");
  const body = await readJson(req);

  const signature = typeof body.signature === "string" ? body.signature.trim() : "";
  const rawTs = typeof body.timestamp === "string" ? body.timestamp.trim() : "";
  if (!signature || !rawTs) {
    throw new ApiError(400, "BAD_REQUEST", "signature and timestamp are required");
  }

  const signedAt = new Date(rawTs);
  if (Number.isNaN(signedAt.getTime()) || signedAt.toISOString() !== rawTs) {
    throw new ApiError(400, "BAD_REQUEST", "timestamp must be an ISO-8601 UTC string");
  }
  const now = Date.now();
  if (signedAt.getTime() > now + MAX_FUTURE_SKEW_MS || signedAt.getTime() < now - MAX_PAST_SKEW_MS) {
    throw new ApiError(400, "STALE_TIMESTAMP", "Signature timestamp is outside the allowed clock window");
  }

  const requestId: string = params.id;

  // Persist expiration outside the signing transaction so throwing 409 does not roll it back.
  await expireStaleSigningRequests({ organizationId: user.organizationId, id: requestId });

  const outcome = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${requestId}))`;

    const request = await tx.signingRequest.findFirst({
      where: { id: requestId, organizationId: user.organizationId },
      include: { slots: { orderBy: { order: "asc" } } },
    });
    if (!request) throw new ApiError(404, "NOT_FOUND", "Signing request not found");

    if (request.status === "EXPIRED") {
      throw new ApiError(409, "REQUEST_EXPIRED", "This signing request has expired");
    }
    if (request.status !== "PENDING" && request.status !== "PARTIALLY_SIGNED") {
      throw new ApiError(409, "REQUEST_CLOSED", `Cannot sign a ${request.status.toLowerCase()} request`);
    }

    const slot = request.slots.find((s) => s.signerUserId === user.userId);
    if (!slot) throw new ApiError(403, "NOT_A_SIGNER", "You are not an assigned signer on this request");
    if (slot.status !== "PENDING") {
      throw new ApiError(409, "ALREADY_RESPONDED", "You have already responded to this request");
    }

    if (request.mode === "SEQUENTIAL") {
      const blocking = request.slots.find((s) => s.order < slot.order && s.status !== "SIGNED");
      if (blocking) {
        throw new ApiError(409, "OUT_OF_ORDER", "Earlier signers must sign before your turn");
      }
    }

    const activeKey = await tx.userKey.findFirst({
      where: { userId: user.userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, publicKey: true },
    });
    if (!activeKey) {
      throw new ApiError(400, "NO_PUBLIC_KEY", "Register an Ed25519 public key before signing");
    }

    const msg = buildSigningMessage({
      merkleRoot: request.merkleRoot,
      requestId: request.id,
      timestamp: signedAt.toISOString(),
    });
    if (!verifyEd25519Signature(activeKey.publicKey, msg, signature)) {
      throw new ApiError(400, "INVALID_SIGNATURE", "Ed25519 signature verification failed");
    }

    await tx.signingSlot.update({
      where: { id: slot.id },
      data: {
        status: "SIGNED",
        signature,
        signedAt,
        userKeyId: activeKey.id,
      },
    });

    const signedCount = request.slots.filter((s) => s.status === "SIGNED").length + 1;
    const nextStatus = signedCount >= request.threshold ? "COMPLETE" : "PARTIALLY_SIGNED";

    const updated = await tx.signingRequest.update({
      where: { id: request.id },
      data: { status: nextStatus },
      include: SIGNING_REQUEST_INCLUDE,
    });

    return { updated, slotId: slot.id, nextStatus, publicKey: activeKey.publicKey };
  });

  const auditEntry = await appendAudit(outcome.updated.documentId, user.userId, "SIGN", {
    requestId: outcome.updated.id,
    slotId: outcome.slotId,
    merkleRoot: outcome.updated.merkleRoot,
    signature,
    signedAt: signedAt.toISOString(),
    publicKey: outcome.publicKey,
    requestStatus: outcome.nextStatus,
  });

  const serialized = serializeSigningRequest(outcome.updated, user.userId);
  if (outcome.nextStatus === "COMPLETE") {
    await notifyOrganization(outcome.updated.organizationId, "signature_completed", {
      subject: `[Vault] Signing complete: "${serialized.documentTitle}"`,
      text: `Signing request ${serialized.id} reached ${serialized.signedCount}/${serialized.threshold} signatures.`,
    });
  }

  return ok({
    signingRequest: serialized,
    auditEntry: {
      seq: auditEntry.seq,
      actionType: auditEntry.actionType,
      actorEmail: user.email,
      timestamp: auditEntry.timestamp,
      previousHash: auditEntry.previousHash,
      currentHash: auditEntry.currentHash,
      payload: auditEntry.payloadData,
    },
  });
});
