import { timingSafeEqual } from "crypto";
import { ApiError, handle, ok } from "@/lib/api";
import { cleanupRefreshTokens } from "@/lib/auth/cleanup";
import { requirePermission } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

function isAuthorizedCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST = handle(async (req) => {
  if (!isAuthorizedCron(req)) {
    try {
      await requirePermission(req, "user:manage");
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
    }
  }

  const deleted = await cleanupRefreshTokens();
  return ok({ deleted });
});
