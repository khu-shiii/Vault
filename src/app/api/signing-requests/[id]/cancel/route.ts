import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import {
  expireStaleSigningRequests,
  serializeSigningRequest,
  SIGNING_REQUEST_INCLUDE,
} from "@/lib/signing-requests";

export const POST = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:upload");
  const requestId: string = params.id;
  await expireStaleSigningRequests({ organizationId: user.organizationId, id: requestId });

  const updated = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${requestId}))`;

    const request = await tx.signingRequest.findFirst({
      where: { id: requestId, organizationId: user.organizationId },
      select: { id: true, createdById: true, status: true },
    });
    if (!request) throw new ApiError(404, "NOT_FOUND", "Signing request not found");

    if (request.createdById !== user.userId && user.role !== "ADMIN") {
      throw new ApiError(403, "FORBIDDEN", "Only the creator or an admin can cancel this request");
    }
    if (request.status !== "PENDING" && request.status !== "PARTIALLY_SIGNED") {
      throw new ApiError(409, "REQUEST_CLOSED", `Cannot cancel a ${request.status.toLowerCase()} request`);
    }

    return tx.signingRequest.update({
      where: { id: request.id },
      data: { status: "CANCELLED" },
      include: SIGNING_REQUEST_INCLUDE,
    });
  });

  return ok({ signingRequest: serializeSigningRequest(updated, user.userId) });
});
