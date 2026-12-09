import type { Prisma } from "@prisma/client";
import { db } from "./db";

export type SecurityAction =
  | "USER_CREATED"
  | "USER_INVITED"
  | "INVITE_REVOKED"
  | "USER_ROLE_CHANGED"
  | "USER_PASSWORD_RESET"
  | "USER_DISABLED"
  | "USER_ENABLED"
  | "ROLE_CREATED"
  | "ROLE_UPDATED"
  | "ROLE_DELETED"
  | "ORG_SETTINGS_UPDATED"
  | "COMPLIANCE_EXPORT_CSV"
  | "COMPLIANCE_EXPORT_BUNDLE"
  | "CHAT_TOOL_CALL";

export async function logSecurityEvent(
  e: { organizationId: string; actorId: string; targetUserId?: string | null; action: SecurityAction; details?: Record<string, unknown> },
  tx: Prisma.TransactionClient | typeof db = db
) {
  await tx.securityEvent.create({
    data: {
      organizationId: e.organizationId,
      actorId: e.actorId,
      targetUserId: e.targetUserId ?? null,
      action: e.action,
      details: (e.details ?? {}) as Prisma.InputJsonValue,
    },
  });
}