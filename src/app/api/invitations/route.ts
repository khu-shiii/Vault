import { randomBytes } from "crypto";
import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveOrgRole } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto/merkle";
import { logSecurityEvent } from "@/lib/security-events";
import { parseEmail } from "@/lib/validation";

export const dynamic = "force-dynamic";

const INVITE_TTL_MS = 7 * 86_400_000;

export const GET = handle(async (req) => {
  const admin = await requirePermission(req, "user:manage");
  const invitations = await db.invitation.findMany({
    where: { organizationId: admin.organizationId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, email: true, role: true, expiresAt: true, usedAt: true, createdAt: true },
  });
  return ok({ invitations });
});

export const POST = handle(async (req) => {
  const admin = await requirePermission(req, "user:manage");
  const body = await readJson(req);
  const email = parseEmail(body.email);
  const resolved = await resolveOrgRole(admin.organizationId, body.role ?? "VIEWER");

  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

  const invitation = await db.$transaction(async (tx) => {
    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new ApiError(409, "EMAIL_TAKEN", "A user with this email already exists");
    }

    await tx.invitation.deleteMany({
      where: { organizationId: admin.organizationId, email, usedAt: null },
    });

    const created = await tx.invitation.create({
      data: { organizationId: admin.organizationId, email, role: resolved.name, roleId: resolved.id, tokenHash, expiresAt },
      select: { id: true, email: true, role: true, expiresAt: true, usedAt: true, createdAt: true },
    });

    await logSecurityEvent(
      {
        organizationId: admin.organizationId,
        actorId: admin.userId,
        action: "USER_INVITED",
        details: { email, role: resolved.name },
      },
      tx
    );

    return created;
  });

  return ok({ invitation, inviteUrl: `/register?invite=${rawToken}`, token: rawToken }, 201);
});
