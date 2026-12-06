import { ApiError } from "./api";
import { db } from "./db";

export function currentMonthKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

export async function checkAndRecordUploadUsage(
  organizationId: string,
  fileSizeBytes: number,
  blocksCount: number,
  month = currentMonthKey()
) {
  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { plan: true, monthlyUploadLimit: true, monthlyBytesLimit: true },
    });
    if (!org) throw new ApiError(404, "NOT_FOUND", "Organization not found");

    const current = await tx.orgMonthlyUsage.upsert({
      where: { uq_org_usage_month: { organizationId, month } },
      create: { organizationId, month },
      update: {},
    });

    if (current.uploadsCount + 1 > org.monthlyUploadLimit) {
      throw new ApiError(
        402,
        "QUOTA_EXCEEDED",
        `Monthly upload quota (${org.monthlyUploadLimit} documents on ${org.plan} plan) exceeded`
      );
    }

    const nextBytes = current.bytesProcessed + BigInt(fileSizeBytes);
    if (nextBytes > org.monthlyBytesLimit) {
      throw new ApiError(
        402,
        "QUOTA_EXCEEDED",
        `Monthly attestation volume quota (${org.monthlyBytesLimit.toString()} bytes on ${org.plan} plan) exceeded`
      );
    }

    return tx.orgMonthlyUsage.update({
      where: { id: current.id },
      data: {
        uploadsCount: { increment: 1 },
        bytesProcessed: { increment: BigInt(fileSizeBytes) },
        blocksCount: { increment: blocksCount },
      },
    });
  });
}

export async function checkAndRecordVerificationUsage(
  organizationId: string,
  count = 1,
  month = currentMonthKey()
) {
  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { plan: true, monthlyVerifyLimit: true },
    });
    if (!org) return null;

    const current = await tx.orgMonthlyUsage.upsert({
      where: { uq_org_usage_month: { organizationId, month } },
      create: { organizationId, month },
      update: {},
    });

    if (current.verificationsCount + count > org.monthlyVerifyLimit) {
      throw new ApiError(
        429,
        "QUOTA_EXCEEDED",
        `Monthly verification quota (${org.monthlyVerifyLimit} verifications on ${org.plan} plan) exceeded`
      );
    }

    return tx.orgMonthlyUsage.update({
      where: { id: current.id },
      data: { verificationsCount: { increment: count } },
    });
  });
}

export async function getOrgUsageSummary(organizationId: string) {
  const month = currentMonthKey();
  const [org, current, history] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: {
        plan: true,
        monthlyUploadLimit: true,
        monthlyVerifyLimit: true,
        monthlyBytesLimit: true,
      },
    }),
    db.orgMonthlyUsage.findUnique({
      where: { uq_org_usage_month: { organizationId, month } },
    }),
    db.orgMonthlyUsage.findMany({
      where: { organizationId },
      orderBy: { month: "desc" },
      take: 6,
    }),
  ]);

  if (!org) throw new ApiError(404, "NOT_FOUND", "Organization not found");

  return {
    plan: org.plan,
    limits: {
      monthlyUploadLimit: org.monthlyUploadLimit,
      monthlyVerifyLimit: org.monthlyVerifyLimit,
      monthlyBytesLimit: org.monthlyBytesLimit.toString(),
    },
    currentMonth: month,
    current: {
      month,
      uploadsCount: current?.uploadsCount ?? 0,
      verificationsCount: current?.verificationsCount ?? 0,
      bytesProcessed: (current?.bytesProcessed ?? 0n).toString(),
      blocksCount: current?.blocksCount ?? 0,
      // Storage-free metric: raw file bytes attested without persisting raw files
      storageSavedBytes: (current?.bytesProcessed ?? 0n).toString(),
    },
    history: [...history]
      .reverse()
      .map((h) => ({
        month: h.month,
        uploadsCount: h.uploadsCount,
        verificationsCount: h.verificationsCount,
        bytesProcessed: h.bytesProcessed.toString(),
        blocksCount: h.blocksCount,
      })),
  };
}
