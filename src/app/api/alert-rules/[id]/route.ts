import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";

export const DELETE = handle(async (req, { params }) => {
  const admin = await requirePermission(req, "user:manage");
  const { count } = await db.alertRule.deleteMany({
    where: { id: params.id, organizationId: admin.organizationId },
  });
  if (count === 0) throw new ApiError(404, "NOT_FOUND", "Alert rule not found");
  return ok({ deleted: true });
});
