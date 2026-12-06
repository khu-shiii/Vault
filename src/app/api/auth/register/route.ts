import { ApiError, clientIp, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { ensureOrgDefaultRoles } from "@/lib/auth/permissions";
import { setAuthCookies, startSession } from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto/merkle";
import { rateLimit } from "@/lib/rate-limit";
import { parseEmail, parsePassword } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const token = new URL(req.url).searchParams.get("invite")?.trim() ?? "";
  if (!token) throw new ApiError(400, "BAD_REQUEST", "Invite token is required");

  const invite = await db.invitation.findUnique({
    where: { tokenHash: sha256(token) },
    select: {
      email: true,
      role: true,
      expiresAt: true,
      usedAt: true,
      organization: { select: { name: true } },
    },
  });

  if (!invite || invite.usedAt || invite.expiresAt <= new Date()) {
    throw new ApiError(404, "INVALID_INVITE", "Invalid or expired invitation");
  }

  return ok({
    invitation: {
      email: invite.email,
      role: invite.role,
      organizationName: invite.organization.name,
      expiresAt: invite.expiresAt,
    },
  });
});

export const POST = handle(async (req) => {
  await rateLimit(`register:${clientIp(req)}`, 5, 60_000);

  const body = await readJson(req);
  const inviteToken =
    typeof body.invite === "string"
      ? body.invite.trim()
      : typeof body.inviteToken === "string"
        ? body.inviteToken.trim()
        : "";
  const password = parsePassword(body.password);
  const passwordHash = await hashPassword(password);

  const user = inviteToken
    ? await db.$transaction(async (tx) => {
        const invite = await tx.invitation.findUnique({
          where: { tokenHash: sha256(inviteToken) },
        });
        if (!invite || invite.usedAt || invite.expiresAt <= new Date()) {
          throw new ApiError(400, "INVALID_INVITE", "Invalid or expired invitation");
        }

        if (body.email !== undefined) {
          const suppliedEmail = parseEmail(body.email);
          if (suppliedEmail !== invite.email) {
            throw new ApiError(400, "EMAIL_MISMATCH", "Email does not match the invitation");
          }
        }

        const claimed = await tx.invitation.updateMany({
          where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new ApiError(400, "INVALID_INVITE", "Invalid or expired invitation");
        }

        if (await tx.user.findUnique({ where: { email: invite.email }, select: { id: true } })) {
          throw new ApiError(409, "EMAIL_TAKEN", "An account with this email already exists");
        }

        const roles = await ensureOrgDefaultRoles(invite.organizationId, tx);
        const matchedRole = roles.find((r) => r.id === invite.roleId || r.name === invite.role);

        return tx.user.create({
          data: {
            email: invite.email,
            passwordHash,
            role: matchedRole?.name ?? invite.role,
            roleId: matchedRole?.id ?? invite.roleId ?? null,
            organizationId: invite.organizationId,
          },
        });
      })
    : await db.$transaction(async (tx) => {
        // Serialise first-account creation so two callers can't both create the initial org.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(827361)`;

        const existingUser = await tx.user.findFirst({ select: { id: true } });
        if (existingUser) {
          throw new ApiError(
            403,
            "INVITE_REQUIRED",
            "Self-registration is closed. Ask an organization administrator for an invite link."
          );
        }

        const email = parseEmail(body.email);
        const rawOrg =
          body.organisationName ?? body.organizationName ?? body.orgName ?? body.organisation ??
          body.organization ?? body.org ?? body.company ?? body.name;
        const orgName = typeof rawOrg === "string" ? rawOrg.trim() : "";
        if (orgName.length < 2 || orgName.length > 100) {
          throw new ApiError(400, "BAD_REQUEST", "Organisation name must be 2 to 100 characters");
        }

        const org = await tx.organization.create({ data: { name: orgName } });
        const roles = await ensureOrgDefaultRoles(org.id, tx);
        const adminRole = roles.find((r) => r.name === "ADMIN");

        return tx.user.create({
          data: {
            email,
            passwordHash,
            role: "ADMIN",
            roleId: adminRole?.id ?? null,
            organizationId: org.id,
          },
        });
      });

  const { access, refresh } = await startSession(user);
  const res = ok(
    { user: { id: user.id, email: user.email, role: user.role, organizationId: user.organizationId } },
    201
  );
  setAuthCookies(res, access, refresh);
  return res;
});
