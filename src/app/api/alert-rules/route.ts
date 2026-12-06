import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";

export const POST = handle(async (req) => {
  const admin = await requirePermission(req, "user:manage");
  const body = await readJson(req);

  const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : "";
  const threshold = body.threshold;
  const windowMinutes = body.windowMinutes;

  if (!name) throw new ApiError(400, "BAD_REQUEST", "Rule name is required");
  if (typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 1 || threshold > 1000) {
    throw new ApiError(400, "BAD_REQUEST", "threshold must be an integer between 1 and 1000");
  }
  if (typeof windowMinutes !== "number" || !Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 10080) {
    throw new ApiError(400, "BAD_REQUEST", "windowMinutes must be an integer between 1 and 10080");
  }

  const rule = await db.alertRule.create({
    data: {
      organizationId: admin.organizationId,
      name,
      type: "FAILED_VERIFICATIONS_PER_IP",
      threshold,
      windowMinutes,
      enabled: true,
    },
  });

  return ok({ rule }, 201);
});
