import { timingSafeEqual } from "crypto";
import { ApiError, handle, ok } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import { createDailyCheckpoint, verifyCheckpointSignature } from "@/lib/transparency";

export const dynamic = "force-dynamic";

function isAuthorizedCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !auth.startsWith("Bearer ")) return false;
  const a = Buffer.from(auth.slice(7), "utf8");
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

  const cp = await createDailyCheckpoint();
  return ok(
    {
      checkpoint: {
        id: cp.id,
        day: cp.day,
        merkleRoot: cp.merkleRoot,
        entryCount: cp.entryCount,
        signature: cp.signature,
        publicKey: cp.publicKey,
        signatureValid: verifyCheckpointSignature(cp),
        createdAt: cp.createdAt.toISOString(),
      },
    },
    201
  );
});
