import type { DocumentStatus } from "@prisma/client";

export function computeDocumentStatus(
  doc: { expiresAt: Date | null; revokedAt: Date | null },
  expiringWindowDays = 7,
  now = new Date()
): DocumentStatus {
  if (doc.revokedAt) return "REVOKED";
  if (doc.expiresAt) {
    const msLeft = doc.expiresAt.getTime() - now.getTime();
    if (msLeft <= 0) return "EXPIRED";
    if (msLeft <= Math.max(1, expiringWindowDays) * 86_400_000) return "EXPIRING";
  }
  return "ACTIVE";
}
