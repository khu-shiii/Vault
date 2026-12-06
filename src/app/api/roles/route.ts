import { ApiError, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { ALL_PERMISSIONS, ensureOrgDefaultRoles, PERMISSION_CATALOG } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/session";
import { logSecurityEvent } from "@/lib/security-events";

export const dynamic = "force-dynamic";

function parsePermissionsInput(input: unknown): string[] {
  if (!Array.isArray(input)) throw new ApiError(400, "BAD_REQUEST", "permissions must be an array");
  const validSet = new Set<string>(ALL_PERMISSIONS);
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== "string" || !validSet.has(item)) {
      throw new ApiError(400, "BAD_REQUEST", `Unknown permission: ${String(item)}`);
    }
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "user:manage");
  const roles = await ensureOrgDefaultRoles(user.organizationId);
  return ok({
    roles: roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      createdAt: r.createdAt,
      permissions: r.permissions.map((p) => p.permission.key),
    })),
    catalog: PERMISSION_CATALOG,
  });
});

export const POST = handle(async (req) => {
  const admin = await requirePermission(req, "role:manage");
  const body = await readJson(req);

  const rawName = typeof body.name === "string" ? body.name.trim().toUpperCase().replace(/\s+/g, "_") : "";
  if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(rawName) || rawName === "PUBLIC_VERIFIER") {
    throw new ApiError(400, "BAD_REQUEST", "Role name must be 2-40 characters (A-Z, 0-9, _)");
  }
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 200) : "";
  const permKeys = parsePermissionsInput(body.permissions ?? []);

  await ensureOrgDefaultRoles(admin.organizationId);

  const created = await db.$transaction(async (tx) => {
    const existing = await tx.orgRole.findUnique({
      where: { uq_org_role_name: { organizationId: admin.organizationId, name: rawName } },
    });
    if (existing) throw new ApiError(409, "ROLE_EXISTS", `Role "${rawName}" already exists`);

    const permRows = await tx.permission.findMany({ where: { key: { in: permKeys } } });
    const role = await tx.orgRole.create({
      data: {
        organizationId: admin.organizationId,
        name: rawName,
        description,
        isSystem: false,
        permissions: {
          create: permRows.map((p) => ({ permissionId: p.id })),
        },
      },
      include: { permissions: { include: { permission: true } } },
    });

    await logSecurityEvent(
      {
        organizationId: admin.organizationId,
        actorId: admin.userId,
        action: "ROLE_CREATED",
        details: { role: role.name, permissions: permKeys },
      },
      tx
    );
    return role;
  });

  return ok(
    {
      role: {
        id: created.id,
        name: created.name,
        description: created.description,
        isSystem: created.isSystem,
        createdAt: created.createdAt,
        permissions: created.permissions.map((p) => p.permission.key),
      },
    },
    201
  );
});
