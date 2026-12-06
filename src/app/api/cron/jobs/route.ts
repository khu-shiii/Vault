import { timingSafeEqual } from "crypto";
import { ApiError, handle, ok } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import { runScheduledJobs } from "@/lib/jobs";

export const dynamic = "force-dynamic";

function isAuthorizedCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !auth.startsWith("Bearer ")) return false;
  const a = Buffer.from(auth.slice(7), "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function run(req: Request) {
  if (!isAuthorizedCron(req)) {
    try {
      await requirePermission(req, "user:manage");
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
    }
  }
  return ok(await runScheduledJobs());
}

export const GET = handle(run);
export const POST = handle(run);
