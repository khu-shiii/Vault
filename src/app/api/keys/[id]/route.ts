import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth/session";

export const DELETE = handle(async (req, { params }) => {
  const user = await requireAuth(req);
  const { count } = await db.userKey.updateMany({
    where: { id: params.id, userId: user.userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw new ApiError(404, "NOT_FOUND", "Active key not found");
  return ok({ revoked: true });
});
