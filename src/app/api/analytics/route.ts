import { handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Raw points for the last 30 days. The client groups them by day with useMemo. */
export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:read");
  const since = new Date(Date.now() - 30 * 86_400_000);

  const attempts = await db.verificationAttempt.findMany({
    where: { verifiedAt: { gte: since }, document: { organizationId: user.organizationId } },
    select: { verifiedAt: true, isAuthentic: true },
    orderBy: { verifiedAt: "asc" },
    take: 5000,
  });

  return ok({
    verifications: attempts.map((a) => ({ at: a.verifiedAt.toISOString(), authentic: a.isAuthentic })),
  });
});