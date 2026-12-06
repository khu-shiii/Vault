import type { NextResponse } from "next/server";
import { ApiError, clientIp } from "../api";
import { db } from "../db";
import { sha256 } from "../crypto/merkle";
import { isIpAllowed } from "../ip-allowlist";
import type { JwtPayload, Role } from "../types";
import { can, DEFAULT_ROLE_PERMISSIONS, type Permission } from "./permissions";
import { accessTtlMs, refreshTtlMs, signAccessToken, signRefreshToken, verifyAccessToken } from "./tokens";

export const ACCESS_COOKIE = "vault_access";
export const REFRESH_COOKIE = "vault_refresh";

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const base = { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production" };

export function setAuthCookies(res: NextResponse, access: string, refresh: string) {
  res.cookies.set(ACCESS_COOKIE, access, { ...base, path: "/", maxAge: accessTtlMs() / 1000 });
  // Refresh cookie is only ever sent to /api/auth/*
  res.cookies.set(REFRESH_COOKIE, refresh, { ...base, path: "/api/auth", maxAge: refreshTtlMs() / 1000 });
}

export function clearAuthCookies(res: NextResponse) {
  res.cookies.set(ACCESS_COOKIE, "", { ...base, path: "/", maxAge: 0 });
  res.cookies.set(REFRESH_COOKIE, "", { ...base, path: "/api/auth", maxAge: 0 });
}

const AUTH_CACHE_TTL_MS = 2_000;
const MAX_AUTH_CACHE_SIZE = 5_000;

interface CachedUserAuth {
  organizationId: string;
  role: Role;
  roleId: string | null;
  permissions: string[];
  ipAllowlist: string[];
  disabledAt: Date | null;
  tokenVersion: number;
  expiresAt: number;
}

const authCache = new Map<string, CachedUserAuth>();

export function invalidateUserAuthCache(userId: string): void {
  authCache.delete(userId);
}

export function invalidateOrgAuthCache(organizationId: string): void {
  for (const [uid, entry] of authCache) {
    if (entry.organizationId === organizationId) {
      authCache.delete(uid);
    }
  }
}

async function getUserAuthState(userId: string): Promise<Omit<CachedUserAuth, "expiresAt"> | null> {
  const now = Date.now();
  const cached = authCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return {
      organizationId: cached.organizationId,
      role: cached.role,
      roleId: cached.roleId,
      permissions: cached.permissions,
      ipAllowlist: cached.ipAllowlist,
      disabledAt: cached.disabledAt,
      tokenVersion: cached.tokenVersion,
    };
  }

  const row = await db.user.findUnique({
    where: { id: userId },
    select: {
      organizationId: true,
      role: true,
      roleId: true,
      disabledAt: true,
      tokenVersion: true,
      roleRef: {
        select: {
          name: true,
          permissions: { select: { permission: { select: { key: true } } } },
        },
      },
      organization: { select: { ipAllowlist: true } },
    },
  });
  if (!row) {
    authCache.delete(userId);
    return null;
  }

  let effectiveRole = row.roleRef?.name ?? row.role;
  let permissions: string[];

  if (row.roleRef) {
    permissions = row.roleRef.permissions.map((p) => p.permission.key);
  } else {
    const orgRole = await db.orgRole.findUnique({
      where: { uq_org_role_name: { organizationId: row.organizationId, name: row.role } },
      select: { name: true, permissions: { select: { permission: { select: { key: true } } } } },
    });
    if (orgRole) {
      effectiveRole = orgRole.name;
      permissions = orgRole.permissions.map((p) => p.permission.key);
    } else {
      permissions = [...(DEFAULT_ROLE_PERMISSIONS[row.role] ?? [])];
    }
  }

  const ipAllowlist = Array.isArray(row.organization?.ipAllowlist)
    ? row.organization.ipAllowlist.filter((x): x is string => typeof x === "string")
    : [];

  if (authCache.size >= MAX_AUTH_CACHE_SIZE) {
    for (const [k, v] of authCache) {
      if (v.expiresAt <= now) authCache.delete(k);
    }
    if (authCache.size >= MAX_AUTH_CACHE_SIZE) authCache.clear();
  }

  const entry = {
    organizationId: row.organizationId,
    role: effectiveRole,
    roleId: row.roleId,
    permissions,
    ipAllowlist,
    disabledAt: row.disabledAt,
    tokenVersion: row.tokenVersion,
  };
  authCache.set(userId, { ...entry, expiresAt: now + AUTH_CACHE_TTL_MS });
  return entry;
}

/** Issues a token pair and stores the refresh token hash (never the token itself). */
export async function startSession(user: {
  id: string;
  email: string;
  role: Role;
  roleId?: string | null;
  organizationId: string;
  tokenVersion?: number;
}) {
  const tokenVersion = user.tokenVersion ?? 1;
  const claims = {
    userId: user.id,
    email: user.email,
    role: user.role,
    roleId: user.roleId ?? null,
    organizationId: user.organizationId,
    tokenVersion,
  };
  const [access, refresh] = await Promise.all([signAccessToken(claims), signRefreshToken(claims)]);
  await db.refreshToken.create({
    data: { userId: user.id, tokenHash: sha256(refresh), expiresAt: new Date(Date.now() + refreshTtlMs()) },
  });
  return { access, refresh };
}

/** Route guard. Re-checks role, permissions, IP allowlist, disabled status, and tokenVersion via a short-lived cache. */
export async function requireAuth(req: Request, roles?: Role[]): Promise<JwtPayload> {
  const token = readCookie(req, ACCESS_COOKIE);
  const user = token ? await verifyAccessToken(token) : null;
  if (!user) throw new ApiError(401, "UNAUTHORIZED", "Authentication required");

  const state = await getUserAuthState(user.userId);
  if (!state || state.disabledAt || state.tokenVersion !== (user.tokenVersion ?? 1)) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
  }

  if (state.ipAllowlist.length > 0 && !isIpAllowed(clientIp(req), state.ipAllowlist)) {
    throw new ApiError(403, "IP_NOT_ALLOWED", "Access denied from this IP address");
  }

  const effectiveUser: JwtPayload = {
    ...user,
    organizationId: state.organizationId,
    role: state.role,
    roleId: state.roleId,
    permissions: state.permissions,
    tokenVersion: state.tokenVersion,
  };
  if (roles && !roles.includes(effectiveUser.role)) {
    throw new ApiError(403, "FORBIDDEN", "Insufficient permissions");
  }
  return effectiveUser;
}

/** Permission guard. Relies on requireAuth for fresh role/permission/IP/revocation checks on every permission. */
export async function requirePermission(req: Request, permission: Permission): Promise<JwtPayload> {
  const user = await requireAuth(req);
  if (!can(user.permissions ?? user.role, permission)) {
    throw new ApiError(403, "FORBIDDEN", "Insufficient permissions");
  }
  return user;
}
