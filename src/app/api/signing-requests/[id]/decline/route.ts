import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import {
  expireStaleSigningRequests,
  serializeSigningRequest,
  SIGNING_REQUEST_INCLUDE,
} from "@/lib/signing-requests";

export const POST = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:read");
  const body = await readJson(req).catch(() => ({} as Record<string, unknown>));
  const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (rawReason.length > 500) {
    throw new ApiError(400, "BAD_REQUEST", "Decline reason must be 500 characters or fewer");
  }

  const requestId: string = params.id;
  await expireStaleSigningRequests({ organizationId: user.organizationId, id: requestId });

  const updated = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${requestId}))`;

    const request = await tx.signingRequest.findFirst({
      where: { id: requestId, organizationId: user.organizationId },
      include: { slots: true },
    });
    if (!request) throw new ApiError(404, "NOT_FOUND", "Signing request not found");
    if (request.status === "EXPIRED") throw new ApiError(409, "REQUEST_EXPIRED", "This signing request has expired");
    if (request.status !== "PENDING" && request.status !== "PARTIALLY_SIGNED") {
      throw new ApiError(409, "REQUEST_CLOSED", `Cannot decline a ${request.status.toLowerCase()} request`);
    }

    const slot = request.slots.find((s) => s.signerUserId === user.userId);
    if (!slot) throw new ApiError(403, "NOT_A_SIGNER", "You are not an assigned signer on this request");
    if (slot.status !== "PENDING") {
      throw new ApiError(409, "ALREADY_RESPONDED", "You have already responded to this request");
    }

    await tx.signingSlot.update({
      where: { id: slot.id },
      data: { status: "DECLINED", declinedReason: rawReason || null },
    });

    return tx.signingRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: SIGNING_REQUEST_INCLUDE,
    });
  });

  return ok({ signingRequest: serializeSigningRequest(updated, user.userId) });
});
