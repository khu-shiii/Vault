import { ApiError, getMaxUploadBytes, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { invalidateOrgAuthCache, requirePermission } from "@/lib/auth/session";
import { isValidIpOrCidr } from "@/lib/ip-allowlist";
import { logSecurityEvent } from "@/lib/security-events";

export const dynamic = "force-dynamic";

function parseStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new ApiError(400, "BAD_REQUEST", `${field} must be an array of strings`);
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new ApiError(400, "BAD_REQUEST", `${field} entries must be strings`);
    const clean = item.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

export const GET = handle(async (req) => {
  const admin = await requirePermission(req, "org:manage");
  const org = await db.organization.findUnique({
    where: { id: admin.organizationId },
    include: { notificationSetting: true },
  });
  if (!org) throw new ApiError(404, "NOT_FOUND", "Organization not found");

  return ok({
    settings: {
      id: org.id,
      name: org.name,
      retentionDays: org.retentionDays,
      expiringWindowDays: org.expiringWindowDays,
      reminderOffsetsDays: org.reminderOffsetsDays,
      allowedMimeTypes: org.allowedMimeTypes,
      maxFileSizeBytes: org.maxFileSizeBytes,
      ipAllowlist: org.ipAllowlist,
      defaultPublicBadge: org.defaultPublicBadge,
      plan: org.plan,
      monthlyUploadLimit: org.monthlyUploadLimit,
      monthlyVerifyLimit: org.monthlyVerifyLimit,
      monthlyBytesLimit: org.monthlyBytesLimit.toString(),
      globalMaxUploadBytes: getMaxUploadBytes(),
      notificationSetting: org.notificationSetting,
    },
  });
});

export const PATCH = handle(async (req) => {
  const admin = await requirePermission(req, "org:manage");
  const body = await readJson(req);

  const data: Record<string, unknown> = {};

  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 2 || name.length > 100) throw new ApiError(400, "BAD_REQUEST", "Organization name must be 2-100 chars");
    data.name = name;
  }

  if (body.retentionDays !== undefined) {
    if (body.retentionDays === null) {
      data.retentionDays = null;
    } else if (typeof body.retentionDays === "number" && Number.isInteger(body.retentionDays) && body.retentionDays > 0 && body.retentionDays <= 3650) {
      data.retentionDays = body.retentionDays;
    } else {
      throw new ApiError(400, "BAD_REQUEST", "retentionDays must be null or 1-3650");
    }
  }

  if (body.expiringWindowDays !== undefined) {
    if (typeof body.expiringWindowDays !== "number" || !Number.isInteger(body.expiringWindowDays) || body.expiringWindowDays < 1 || body.expiringWindowDays > 365) {
      throw new ApiError(400, "BAD_REQUEST", "expiringWindowDays must be 1-365");
    }
    data.expiringWindowDays = body.expiringWindowDays;
  }

  if (body.reminderOffsetsDays !== undefined) {
    if (!Array.isArray(body.reminderOffsetsDays) || body.reminderOffsetsDays.some((n) => typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 365)) {
      throw new ApiError(400, "BAD_REQUEST", "reminderOffsetsDays must be an array of integers (0-365)");
    }
    data.reminderOffsetsDays = body.reminderOffsetsDays;
  }

  if (body.allowedMimeTypes !== undefined) {
    data.allowedMimeTypes = parseStringArray(body.allowedMimeTypes, "allowedMimeTypes").map((m) => m.toLowerCase());
  }

  if (body.maxFileSizeBytes !== undefined) {
    if (body.maxFileSizeBytes === null) {
      data.maxFileSizeBytes = null;
    } else if (
      typeof body.maxFileSizeBytes === "number" &&
      Number.isInteger(body.maxFileSizeBytes) &&
      body.maxFileSizeBytes > 0 &&
      body.maxFileSizeBytes <= getMaxUploadBytes()
    ) {
      data.maxFileSizeBytes = body.maxFileSizeBytes;
    } else {
      throw new ApiError(400, "BAD_REQUEST", `maxFileSizeBytes must be null or between 1 and ${getMaxUploadBytes()}`);
    }
  }

  if (body.ipAllowlist !== undefined) {
    const entries = parseStringArray(body.ipAllowlist, "ipAllowlist");
    for (const entry of entries) {
      if (!isValidIpOrCidr(entry)) {
        throw new ApiError(400, "BAD_REQUEST", `Invalid IP or CIDR entry: ${entry}`);
      }
    }
    data.ipAllowlist = entries;
  }

  if (body.defaultPublicBadge !== undefined) {
    if (typeof body.defaultPublicBadge !== "boolean") throw new ApiError(400, "BAD_REQUEST", "defaultPublicBadge must be boolean");
    data.defaultPublicBadge = body.defaultPublicBadge;
  }

  if (body.plan !== undefined) {
    if (typeof body.plan !== "string" || !["FREE", "PRO", "ENTERPRISE"].includes(body.plan.toUpperCase())) {
      throw new ApiError(400, "BAD_REQUEST", "plan must be FREE, PRO, or ENTERPRISE");
    }
    data.plan = body.plan.toUpperCase();
  }

  if (body.monthlyUploadLimit !== undefined) {
    if (typeof body.monthlyUploadLimit !== "number" || !Number.isInteger(body.monthlyUploadLimit) || body.monthlyUploadLimit < 1) {
      throw new ApiError(400, "BAD_REQUEST", "monthlyUploadLimit must be a positive integer");
    }
    data.monthlyUploadLimit = body.monthlyUploadLimit;
  }

  if (body.monthlyVerifyLimit !== undefined) {
    if (typeof body.monthlyVerifyLimit !== "number" || !Number.isInteger(body.monthlyVerifyLimit) || body.monthlyVerifyLimit < 1) {
      throw new ApiError(400, "BAD_REQUEST", "monthlyVerifyLimit must be a positive integer");
    }
    data.monthlyVerifyLimit = body.monthlyVerifyLimit;
  }

  if (body.monthlyBytesLimit !== undefined) {
    const parsed = BigInt(typeof body.monthlyBytesLimit === "string" || typeof body.monthlyBytesLimit === "number" ? body.monthlyBytesLimit : -1);
    if (parsed <= 0n) throw new ApiError(400, "BAD_REQUEST", "monthlyBytesLimit must be positive");
    data.monthlyBytesLimit = parsed;
  }

  const notifBody = body.notificationSetting as Record<string, unknown> | undefined;

  const updated = await db.$transaction(async (tx) => {
    const org = await tx.organization.update({
      where: { id: admin.organizationId },
      data,
      include: { notificationSetting: true },
    });

    if (notifBody && typeof notifBody === "object") {
      const emailEnabled = typeof notifBody.emailEnabled === "boolean" ? notifBody.emailEnabled : undefined;
      const slackEnabled = typeof notifBody.slackEnabled === "boolean" ? notifBody.slackEnabled : undefined;
      const slackWebhookUrl =
        notifBody.slackWebhookUrl === null
          ? null
          : typeof notifBody.slackWebhookUrl === "string"
            ? notifBody.slackWebhookUrl.trim() || null
            : undefined;
      const emailRecipients = Array.isArray(notifBody.emailRecipients)
        ? notifBody.emailRecipients.filter((x): x is string => typeof x === "string" && x.includes("@"))
        : undefined;
      const events =
        notifBody.events && typeof notifBody.events === "object" && !Array.isArray(notifBody.events)
          ? notifBody.events
          : undefined;

      await tx.notificationSetting.upsert({
        where: { organizationId: admin.organizationId },
        create: {
          organizationId: admin.organizationId,
          emailEnabled: emailEnabled ?? false,
          emailRecipients: emailRecipients ?? [],
          slackEnabled: slackEnabled ?? false,
          slackWebhookUrl: slackWebhookUrl ?? null,
          ...(events ? { events } : {}),
        },
        update: {
          ...(emailEnabled !== undefined && { emailEnabled }),
          ...(emailRecipients !== undefined && { emailRecipients }),
          ...(slackEnabled !== undefined && { slackEnabled }),
          ...(slackWebhookUrl !== undefined && { slackWebhookUrl }),
          ...(events !== undefined && { events }),
        },
      });
    }

    await logSecurityEvent(
      {
        organizationId: admin.organizationId,
        actorId: admin.userId,
        action: "ORG_SETTINGS_UPDATED",
        details: { updatedFields: Object.keys(data) },
      },
      tx
    );

    return tx.organization.findUnique({
      where: { id: admin.organizationId },
      include: { notificationSetting: true },
    });
  });

  invalidateOrgAuthCache(admin.organizationId);

  return ok({
    settings: updated
      ? {
          id: updated.id,
          name: updated.name,
          retentionDays: updated.retentionDays,
          expiringWindowDays: updated.expiringWindowDays,
          reminderOffsetsDays: updated.reminderOffsetsDays,
          allowedMimeTypes: updated.allowedMimeTypes,
          maxFileSizeBytes: updated.maxFileSizeBytes,
          ipAllowlist: updated.ipAllowlist,
          defaultPublicBadge: updated.defaultPublicBadge,
          plan: updated.plan,
          monthlyUploadLimit: updated.monthlyUploadLimit,
          monthlyVerifyLimit: updated.monthlyVerifyLimit,
          monthlyBytesLimit: updated.monthlyBytesLimit.toString(),
          globalMaxUploadBytes: getMaxUploadBytes(),
          notificationSetting: updated.notificationSetting,
        }
      : null,
  });
});
