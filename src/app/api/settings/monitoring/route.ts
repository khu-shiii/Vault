import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const admin = await requirePermission(req, "user:manage");
  const [org, notificationSetting, alertRules, alertEvents, tamperAlerts] = await Promise.all([
    db.organization.findUniqueOrThrow({
      where: { id: admin.organizationId },
      select: { retentionDays: true, expiringWindowDays: true, reminderOffsetsDays: true },
    }),
    db.notificationSetting.findUnique({ where: { organizationId: admin.organizationId } }),
    db.alertRule.findMany({ where: { organizationId: admin.organizationId }, orderBy: { createdAt: "desc" } }),
    db.alertEvent.findMany({
      where: { organizationId: admin.organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    db.tamperAlert.findMany({
      where: { organizationId: admin.organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { document: { select: { title: true } } },
    }),
  ]);

  return ok({
    retention: org,
    notifications: notificationSetting ?? {
      emailEnabled: false,
      emailRecipients: [],
      slackEnabled: false,
      slackWebhookUrl: null,
      events: {
        upload: true,
        signature_requested: true,
        signature_completed: true,
        failed_verification: true,
        tamper_alert: true,
        expiry: true,
      },
    },
    alertRules,
    alertEvents,
    tamperAlerts,
  });
});

export const PATCH = handle(async (req) => {
  const admin = await requirePermission(req, "user:manage");
  const body = await readJson(req);

  if (body.retention && typeof body.retention === "object" && !Array.isArray(body.retention)) {
    const r = body.retention as Record<string, unknown>;
    const retentionDays =
      r.retentionDays === null || r.retentionDays === ""
        ? null
        : typeof r.retentionDays === "number" && Number.isInteger(r.retentionDays) && r.retentionDays > 0
          ? r.retentionDays
          : undefined;
    if (r.retentionDays !== undefined && retentionDays === undefined) {
      throw new ApiError(400, "BAD_REQUEST", "retentionDays must be a positive integer or null");
    }

    const expiringWindowDays =
      typeof r.expiringWindowDays === "number" && Number.isInteger(r.expiringWindowDays) && r.expiringWindowDays >= 1
        ? r.expiringWindowDays
        : undefined;

    let reminderOffsetsDays: number[] | undefined;
    if (Array.isArray(r.reminderOffsetsDays)) {
      reminderOffsetsDays = r.reminderOffsetsDays.filter(
        (n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 365
      );
    }

    await db.organization.update({
      where: { id: admin.organizationId },
      data: {
        ...(retentionDays !== undefined && { retentionDays }),
        ...(expiringWindowDays !== undefined && { expiringWindowDays }),
        ...(reminderOffsetsDays !== undefined && { reminderOffsetsDays }),
      },
    });
  }

  if (body.notifications && typeof body.notifications === "object" && !Array.isArray(body.notifications)) {
    const n = body.notifications as Record<string, unknown>;
    const slackUrl = typeof n.slackWebhookUrl === "string" ? n.slackWebhookUrl.trim() : null;
    if (slackUrl && !slackUrl.startsWith("https://")) {
      throw new ApiError(400, "BAD_REQUEST", "Slack webhook URL must start with https://");
    }

    const recipients = Array.isArray(n.emailRecipients)
      ? n.emailRecipients
          .filter((e): e is string => typeof e === "string" && e.includes("@"))
          .map((e) => e.trim().toLowerCase())
      : undefined;

    await db.notificationSetting.upsert({
      where: { organizationId: admin.organizationId },
      create: {
        organizationId: admin.organizationId,
        emailEnabled: Boolean(n.emailEnabled),
        emailRecipients: recipients ?? [],
        slackEnabled: Boolean(n.slackEnabled),
        slackWebhookUrl: slackUrl || null,
        events:
          n.events && typeof n.events === "object" && !Array.isArray(n.events)
            ? (n.events as object)
            : undefined,
      },
      update: {
        ...(typeof n.emailEnabled === "boolean" && { emailEnabled: n.emailEnabled }),
        ...(recipients !== undefined && { emailRecipients: recipients }),
        ...(typeof n.slackEnabled === "boolean" && { slackEnabled: n.slackEnabled }),
        ...(n.slackWebhookUrl !== undefined && { slackWebhookUrl: slackUrl || null }),
        ...(n.events && typeof n.events === "object" && !Array.isArray(n.events)
          ? { events: n.events as object }
          : {}),
      },
    });
  }

  return ok({ updated: true });
});
