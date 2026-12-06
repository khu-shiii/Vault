import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth/session";
import { normalizeEd25519PublicKey } from "@/lib/crypto/signing";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requireAuth(req);
  const keys = await db.userKey.findMany({
    where: { userId: user.userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, publicKey: true, createdAt: true, revokedAt: true },
  });
  const activeKey = keys.find((k) => k.revokedAt === null) ?? null;
  return ok({ keys, activeKey });
});

export const POST = handle(async (req) => {
  const user = await requireAuth(req);
  const body = await readJson(req);
  if (typeof body.publicKey !== "string" || !body.publicKey.trim()) {
    throw new ApiError(400, "BAD_REQUEST", "publicKey is required");
  }

  let normalized: string;
  try {
    normalized = normalizeEd25519PublicKey(body.publicKey);
  } catch (err) {
    throw new ApiError(400, "INVALID_PUBLIC_KEY", (err as Error).message);
  }

  const key = await db.$transaction(async (tx) => {
    await tx.userKey.updateMany({
      where: { userId: user.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return tx.userKey.create({
      data: { userId: user.userId, publicKey: normalized },
      select: { id: true, publicKey: true, createdAt: true, revokedAt: true },
    });
  });

  return ok({ key }, 201);
});
