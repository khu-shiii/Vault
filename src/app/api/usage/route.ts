import { handle, ok } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import { getOrgUsageSummary } from "@/lib/usage";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:read");
  const usage = await getOrgUsageSummary(user.organizationId);
  return ok({ usage });
});
