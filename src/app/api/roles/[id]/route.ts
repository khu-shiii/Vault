import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { invalidateOrgAuthCache, requirePermission } from "@/lib/auth/session";
import { logSecurityEvent } from "@/lib/security-events";

export const dynamic = "force-dynamic";

export const PATCH = handle(async (req, { params }) => {
  const admin = await requirePermission(req, "role:manage");
  const body = await readJson(req);

  const role = await db.orgRole.findFirst({
    where: { id: params.id, organizationId: admin.organizationId },
    include: { permissions: { include: { permission: true } } },
  });
  if (!role) throw new ApiError(404, "NOT_FOUND", "Role not found");

  let permKeys: string[] | undefined;
  if (body.permissions !== undefined) {
    if (!Array.isArray(body.permissions)) throw new ApiError(400, "BAD_REQUEST", "permissions must be an array");
    const valid = new Set<string>(ALL_PERMISSIONS);
    permKeys = [];
    for (const item of body.permissions) {
      if (typeof item !== "string" || !valid.has(item)) {
        throw new ApiError(400, "BAD_REQUEST", `Unknown permission: ${String(item)}`);
      }
      if (!permKeys.includes(item)) permKeys.push(item);
    }
    if (role.name === "ADMIN") {
      for (const reqPerm of ["user:manage", "role:manage", "org:manage"]) {
        if (!permKeys.includes(reqPerm)) {
          throw new ApiError(400, "BAD_REQUEST", `ADMIN role must retain ${reqPerm}`);
        }
      }
    }
  }

  const description =
    typeof body.description === "string" ? body.description.trim().slice(0, 200) : undefined;

  const updated = await db.$transaction(async (tx) => {
    if (permKeys !== undefined) {
      const permRows = await tx.permission.findMany({ where: { key: { in: permKeys } } });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      if (permRows.length > 0) {
        await tx.rolePermission.createMany({
          data: permRows.map((p) => ({ roleId: role.id, permissionId: p.id })),
          skipDuplicates: true,
        });
      }
    }

    const saved = await tx.orgRole.update({
      where: { id: role.id },
      data: { ...(description !== undefined && { description }) },
      include: { permissions: { include: { permission: true } } },
    });

    await logSecurityEvent(
      {
        organizationId: admin.organizationId,
        actorId: admin.userId,
        action: "ROLE_UPDATED",
        details: { role: role.name, permissions: permKeys ?? saved.permissions.map((p) => p.permission.key) },
      },
      tx
    );

    return saved;
  });

  invalidateOrgAuthCache(admin.organizationId);

  return ok({
    role: {
      id: updated.id,
      name: updated.name,
      description: updated.description,
      isSystem: updated.isSystem,
      createdAt: updated.createdAt,
      permissions: updated.permissions.map((p) => p.permission.key),
    },
  });
});

export const DELETE = handle(async (req, { params }) => {
  const admin = await requirePermission(req, "role:manage");
  const role = await db.orgRole.findFirst({
    where: { id: params.id, organizationId: admin.organizationId },
  });
  if (!role) throw new ApiError(404, "NOT_FOUND", "Role not found");
  if (role.isSystem) throw new ApiError(400, "SYSTEM_ROLE", "Default system roles cannot be deleted");

  const assignedCount = await db.user.count({
    where: { organizationId: admin.organizationId, OR: [{ roleId: role.id }, { role: role.name }] },
  });
  if (assignedCount > 0) {
    throw new ApiError(409, "ROLE_IN_USE", "Reassign users before deleting this role");
  }

  await db.$transaction(async (tx) => {
    await tx.orgRole.delete({ where: { id: role.id } });
    await logSecurityEvent(
      {
        organizationId: admin.organizationId,
        actorId: admin.userId,
        action: "ROLE_DELETED",
        details: { role: role.name },
      },
      tx
    );
  });

  invalidateOrgAuthCache(admin.organizationId);
  return ok({ deleted: true });
});
