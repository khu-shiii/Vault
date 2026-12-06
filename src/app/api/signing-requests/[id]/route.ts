import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import {
  expireStaleSigningRequests,
  serializeSigningRequest,
  SIGNING_REQUEST_INCLUDE,
} from "@/lib/signing-requests";

export const dynamic = "force-dynamic";

export const GET = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:read");
  await expireStaleSigningRequests({ organizationId: user.organizationId, id: params.id });

  const request = await db.signingRequest.findFirst({
    where: { id: params.id, organizationId: user.organizationId },
    include: SIGNING_REQUEST_INCLUDE,
  });
  if (!request) throw new ApiError(404, "NOT_FOUND", "Signing request not found");

  return ok({ signingRequest: serializeSigningRequest(request, user.userId) });
});
