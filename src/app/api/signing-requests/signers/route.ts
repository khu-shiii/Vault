import { handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:upload");
  const members = await db.user.findMany({
    where: {
      organizationId: user.organizationId,
      disabledAt: null,
      role: { in: ["ADMIN", "SIGNER", "VIEWER"] },
    },
    orderBy: { email: "asc" },
    select: {
      id: true,
      email: true,
      role: true,
      keys: { where: { revokedAt: null }, take: 1, select: { id: true } },
    },
  });

  return ok({
    signers: members.map((m) => ({
      id: m.id,
      email: m.email,
      role: m.role,
      hasActiveKey: m.keys.length > 0,
    })),
  });
});
