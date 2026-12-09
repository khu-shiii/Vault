import { ApiError } from "../api";
import { db } from "../db";
import type { Role } from "../types";

export type Permission =
  | "document:read"
  | "document:upload"
  | "user:manage"
  | "role:manage"
  | "org:manage"
  | "signing:request"
  | "signing:sign"
  | "audit:export"
  | "monitoring:manage";

export const PERMISSION_CATALOG: { key: Permission; description: string }[] = [
  { key: "document:read", description: "Read documents, versions, and audit trails" },
  { key: "document:upload", description: "Upload and attest new documents" },
  { key: "user:manage", description: "Invite, create, disable, and update users" },
  { key: "role:manage", description: "Create, edit, and delete custom roles" },
  { key: "org:manage", description: "Manage organization settings and quotas" },
  { key: "signing:request", description: "Create and cancel multi-party signing requests" },
  { key: "signing:sign", description: "Sign or decline assigned signing requests" },
  { key: "audit:export", description: "Export compliance audit trails and signed bundles" },
  { key: "monitoring:manage", description: "Manage alert rules, notifications, and storage connectors" },
];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_CATALOG.map((p) => p.key);

const VIEWER: Permission[] = ["document:read"];
const SIGNER: Permission[] = [...VIEWER, "document:upload", "signing:request", "signing:sign"];
const ADMIN: Permission[] = [...ALL_PERMISSIONS];

/** Fallback matrix for legacy users without a roleId or synchronous checks. */
export const DEFAULT_ROLE_PERMISSIONS: Record<string, Permission[]> = {
  ADMIN,
  SIGNER,
  VIEWER,
  PUBLIC_VERIFIER: [],
};

export const can = (roleOrPermissions: Role | readonly string[], permission: Permission): boolean => {
  if (Array.isArray(roleOrPermissions)) {
    return roleOrPermissions.includes(permission);
  }
  return DEFAULT_ROLE_PERMISSIONS[roleOrPermissions as string]?.includes(permission) ?? false;
};

/** Default roles an admin may hand out. */
export const ASSIGNABLE_ROLES: Role[] = ["SIGNER", "VIEWER"];

type DbClient = Pick<typeof db, "permission" | "orgRole" | "rolePermission">;

let permissionsSeeded = false;

export async function ensurePermissionCatalog(client: DbClient = db): Promise<void> {
  if (permissionsSeeded && client === db) return;
  for (const item of PERMISSION_CATALOG) {
    await client.permission.upsert({
      where: { key: item.key },
      update: { description: item.description },
      create: { key: item.key, description: item.description },
    });
  }
  if (client === db) permissionsSeeded = true;
}

const DEFAULT_ROLES: { name: "ADMIN" | "SIGNER" | "VIEWER"; description: string; permissions: Permission[] }[] = [
  { name: "ADMIN", description: "Full organization administrator", permissions: ADMIN },
  { name: "SIGNER", description: "Can attest documents and participate in signing workflows", permissions: SIGNER },
  { name: "VIEWER", description: "Read-only access to organization documents", permissions: VIEWER },
];

export async function ensureOrgDefaultRoles(organizationId: string, client: DbClient = db) {
  await ensurePermissionCatalog(client);
  const existing = await client.orgRole.findMany({
    where: { organizationId },
    include: { permissions: { include: { permission: true } } },
    orderBy: { createdAt: "asc" },
  });

  if (existing.length >= 3 && ["ADMIN", "SIGNER", "VIEWER"].every((n) => existing.some((r) => r.name === n))) {
    return existing;
  }

  const allPerms = await client.permission.findMany();
  const permByKey = new Map(allPerms.map((p) => [p.key, p.id]));

  for (const def of DEFAULT_ROLES) {
    const found = existing.find((r) => r.name === def.name);
    if (!found) {
      try{
        const created = await client.orgRole.create({
          data: {
            organizationId,
            name: def.name,
            description: def.description,
            isSystem: true,
          },
        });
        const links = def.permissions
          .map((key) => permByKey.get(key))
          .filter((id): id is string => Boolean(id))
          .map((permissionId) => ({ roleId: created.id, permissionId }));
        if (links.length > 0) {
          await client.rolePermission.createMany({ data: links, skipDuplicates: true });
        }
      }
      catch (err: unknown) {
        const code = typeof err === "object" && err !== null && "code" in err ? (err as { code?: string }).code : undefined;
        if (code !== "P2002") throw err;
      }
      
    }
  }

  return client.orgRole.findMany({
    where: { organizationId },
    include: { permissions: { include: { permission: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function resolveOrgRole(
  organizationId: string,
  roleInput: unknown,
  client: DbClient = db,
  opts: { allowAdmin?: boolean } = {}
): Promise<{ name: string; id: string }> {
  if (typeof roleInput !== "string" || !roleInput.trim()) {
    throw new ApiError(400, "BAD_REQUEST", "Role is required");
  }
  const normalized = roleInput.trim().toUpperCase();
  if (normalized === "PUBLIC_VERIFIER" || (!opts.allowAdmin && normalized === "ADMIN")) {
    throw new ApiError(400, "BAD_REQUEST", `Role "${normalized}" cannot be assigned`);
  }

  const roles = await ensureOrgDefaultRoles(organizationId, client);
  const matched = roles.find((r) => r.id === roleInput.trim() || r.name.toUpperCase() === normalized);
  if (!matched) {
    throw new ApiError(400, "BAD_REQUEST", `Unknown role "${roleInput}" for this organization`);
  }
  if (!opts.allowAdmin && matched.name === "ADMIN") {
    throw new ApiError(400, "BAD_REQUEST", 'Role "ADMIN" cannot be assigned');
  }
  return { name: matched.name, id: matched.id };
}
