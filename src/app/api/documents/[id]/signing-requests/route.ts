import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import {
  expireStaleSigningRequests,
  serializeSigningRequest,
  SIGNING_REQUEST_INCLUDE,
} from "@/lib/signing-requests";
import { notifyOrganization } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export const GET = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:read");
  const doc = await db.document.findFirst({
    where: { id: params.id, organizationId: user.organizationId },
    select: { id: true },
  });
  if (!doc) throw new ApiError(404, "NOT_FOUND", "Document not found");

  await expireStaleSigningRequests({ organizationId: user.organizationId, documentId: doc.id });

  const requests = await db.signingRequest.findMany({
    where: { documentId: doc.id, organizationId: user.organizationId },
    orderBy: { createdAt: "desc" },
    include: SIGNING_REQUEST_INCLUDE,
  });

  return ok({
    signingRequests: requests.map((r) => serializeSigningRequest(r, user.userId)),
  });
});

export const POST = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:upload");
  const doc = await db.document.findFirst({
    where: { id: params.id, organizationId: user.organizationId },
    select: { id: true, merkleRoot: true },
  });
  if (!doc) throw new ApiError(404, "NOT_FOUND", "Document not found");

  const body = await readJson(req);
  const rawSigners = Array.isArray(body.signerIds) ? body.signerIds : [];
  const signerIds: string[] = [];
  const seen = new Set<string>();
  for (const s of rawSigners) {
    if (typeof s !== "string" || !s.trim()) {
      throw new ApiError(400, "BAD_REQUEST", "signerIds must be non-empty user ID strings");
    }
    const id = s.trim();
    if (!seen.has(id)) {
      seen.add(id);
      signerIds.push(id);
    }
  }
  if (signerIds.length === 0 || signerIds.length > 50) {
    throw new ApiError(400, "BAD_REQUEST", "Provide between 1 and 50 unique signers");
  }

  const mode = body.mode === undefined ? "PARALLEL" : body.mode;
  if (mode !== "SEQUENTIAL" && mode !== "PARALLEL") {
    throw new ApiError(400, "BAD_REQUEST", "mode must be SEQUENTIAL or PARALLEL");
  }

  const threshold = body.threshold === undefined ? signerIds.length : body.threshold;
  if (typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 1 || threshold > signerIds.length) {
    throw new ApiError(400, "BAD_REQUEST", `threshold must be an integer between 1 and ${signerIds.length}`);
  }

  let deadline: Date | null = null;
  if (body.deadline !== undefined && body.deadline !== null && body.deadline !== "") {
    if (typeof body.deadline !== "string") throw new ApiError(400, "BAD_REQUEST", "Invalid deadline");
    const parsed = new Date(body.deadline);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      throw new ApiError(400, "BAD_REQUEST", "deadline must be a valid future ISO timestamp");
    }
    deadline = parsed;
  }

  const validSigners = await db.user.findMany({
    where: {
      id: { in: signerIds },
      organizationId: user.organizationId,
      disabledAt: null,
    },
    select: { id: true },
  });
  if (validSigners.length !== signerIds.length) {
    throw new ApiError(400, "INVALID_SIGNERS", "All signers must be active users in your organization");
  }

  const created = await db.signingRequest.create({
    data: {
      documentId: doc.id,
      organizationId: user.organizationId,
      createdById: user.userId,
      merkleRoot: doc.merkleRoot,
      mode,
      threshold,
      deadline,
      slots: {
        create: signerIds.map((signerUserId, idx) => ({
          signerUserId,
          order: idx + 1,
        })),
      },
    },
    include: SIGNING_REQUEST_INCLUDE,
  });

  const serialized = serializeSigningRequest(created, user.userId);
  await notifyOrganization(user.organizationId, "signature_requested", {
    subject: `[Vault] Signature requested on "${serialized.documentTitle}"`,
    text: `${user.email} requested ${serialized.threshold} of ${serialized.slots.length} signature(s) (${serialized.mode}).`,
    extraRecipients: serialized.slots.map((s) => s.signerEmail),
  });

  return ok({ signingRequest: serialized }, 201);
});
