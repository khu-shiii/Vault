import { db } from "../db";

const DEFAULT_REVOKED_GRACE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Deletes expired refresh tokens and revoked tokens older than revokedGraceMs.
 * Keeping recently revoked tokens briefly preserves rotation-replay theft detection.
 */
export async function cleanupRefreshTokens(revokedGraceMs = DEFAULT_REVOKED_GRACE_MS): Promise<number> {
  const now = new Date();
  const revokedBefore = new Date(now.getTime() - Math.max(0, revokedGraceMs));

  const { count } = await db.refreshToken.deleteMany({
    where: {
      OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: revokedBefore } }],
    },
  });
  return count;
}

let scheduled = false;

export function startRefreshTokenCleanupSchedule(): void {
  if (scheduled || process.env.NODE_ENV === "test") return;
  scheduled = true;

  const intervalMs = Math.max(
    60_000,
    Number(process.env.TOKEN_CLEANUP_INTERVAL_MS) || DEFAULT_INTERVAL_MS
  );

  const timer = setInterval(() => {
    cleanupRefreshTokens().catch((err) => {
      console.error("Refresh token cleanup failed:", err);
    });
  }, intervalMs);

  // Do not block graceful process shutdown.
  timer.unref?.();
}
