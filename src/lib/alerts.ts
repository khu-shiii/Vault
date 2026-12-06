import { db } from "./db";
import { emitOrgEvent } from "./events-bus";
import { notifyOrganization } from "./notifications";

/**
 * Evaluates org-defined alert rules on failed verification writes.
 * Creates an AlertEvent, emits an SSE event, and dispatches org notifications.
 */
export async function evaluateVerificationAlertRules(input: {
  organizationId: string;
  ipHash: string;
  documentId?: string;
}): Promise<number> {
  const rules = await db.alertRule.findMany({
    where: {
      organizationId: input.organizationId,
      enabled: true,
      type: "FAILED_VERIFICATIONS_PER_IP",
    },
  });

  if (rules.length === 0) return 0;

  let triggered = 0;
  const now = Date.now();

  for (const rule of rules) {
    const since = new Date(now - rule.windowMinutes * 60_000);
    const failCount = await db.verificationAttempt.count({
      where: {
        isAuthentic: false,
        ipAddressHash: input.ipHash,
        verifiedAt: { gte: since },
        document: { organizationId: input.organizationId },
      },
    });

    if (failCount <= rule.threshold) continue;

    // Avoid flooding duplicate alerts for the same rule + IP within the active window.
    const recentSame = await db.alertEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        ruleId: rule.id,
        createdAt: { gte: since },
      },
      select: { id: true, metadata: true },
      orderBy: { createdAt: "desc" },
    });
    const prevIp =
      recentSame?.metadata && typeof recentSame.metadata === "object" && !Array.isArray(recentSame.metadata)
        ? (recentSame.metadata as Record<string, unknown>).ipHash
        : undefined;
    if (prevIp === input.ipHash) continue;

    const message = `Rule "${rule.name}": ${failCount} failed verifications from one IP hash within ${rule.windowMinutes}m (threshold ${rule.threshold}).`;
    const alert = await db.alertEvent.create({
      data: {
        organizationId: input.organizationId,
        ruleId: rule.id,
        type: rule.type,
        severity: "warning",
        message,
        metadata: {
          ipHash: input.ipHash,
          failCount,
          threshold: rule.threshold,
          windowMinutes: rule.windowMinutes,
          documentId: input.documentId ?? null,
        },
      },
    });

    triggered += 1;
    emitOrgEvent(input.organizationId, "alert", {
      id: alert.id,
      type: alert.type,
      severity: alert.severity,
      message: alert.message,
    });

    await notifyOrganization(input.organizationId, "failed_verification", {
      subject: `[Vault Alert] ${rule.name}`,
      text: message,
    });
  }

  return triggered;
}
