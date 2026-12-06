import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import { logSecurityEvent } from "@/lib/security-events";

export const DELETE = handle(async (req, { params }) => {
  const admin = await requirePermission(req, "user:manage");

  await db.$transaction(async (tx) => {
    const invite = await tx.invitation.findFirst({
      where: { id: params.id, organizationId: admin.organizationId, usedAt: null },
      select: { id: true, email: true },
    });
    if (!invite) throw new ApiError(404, "NOT_FOUND", "Pending invitation not found");

    await tx.invitation.delete({ where: { id: invite.id } });
    await logSecurityEvent(
      {
        organizationId: admin.organizationId,
        actorId: admin.userId,
        action: "INVITE_REVOKED",
        details: { email: invite.email },
      },
      tx
    );
  });

  return ok({ revoked: true });
});
