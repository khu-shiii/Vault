import { handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import {
  expireStaleSigningRequests,
  serializeSigningRequest,
  SIGNING_REQUEST_INCLUDE,
} from "@/lib/signing-requests";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:read");
  const scope = new URL(req.url).searchParams.get("scope") ?? "inbox";

  await expireStaleSigningRequests({ organizationId: user.organizationId });

  const where =
    scope === "all"
      ? { organizationId: user.organizationId }
      : {
          organizationId: user.organizationId,
          status: { in: ["PENDING" as const, "PARTIALLY_SIGNED" as const] },
          slots: { some: { signerUserId: user.userId, status: "PENDING" as const } },
        };

  const rows = await db.signingRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 100,
    include: SIGNING_REQUEST_INCLUDE,
  });

  const serialized = rows.map((r) => serializeSigningRequest(r, user.userId));
  const filtered = scope === "inbox" ? serialized.filter((r) => r.canSignNow) : serialized;

  return ok({ signingRequests: filtered });
});
