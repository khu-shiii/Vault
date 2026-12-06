import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  existingUser: null as { id: string } | null,
  createdUser: null as { id: string; email: string; role: string; organizationId: string } | null,
}));

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const roles: { id: string; name: string; permissions: { permission: { key: string } }[] }[] = [];
      const perms = new Map<string, { id: string; key: string }>();
      const tx = {
        $executeRaw: async () => 1,
        organization: {
          create: async ({ data }: { data: { name: string } }) => ({ id: "first-org-id", name: data.name }),
        },
        permission: {
          upsert: async ({ create }: { create: { key: string; description: string } }) => {
            const p = perms.get(create.key) ?? { id: `perm-${create.key}`, key: create.key };
            perms.set(create.key, p);
            return p;
          },
          findMany: async () => Array.from(perms.values()),
        },
        orgRole: {
          findMany: async () => roles,
          create: async ({ data }: { data: { name: string } }) => {
            const r = { id: `role-${data.name}`, name: data.name, permissions: [] };
            roles.push(r);
            return r;
          },
        },
        rolePermission: {
          createMany: async () => ({ count: 0 }),
        },
        user: {
          findFirst: async () => state.existingUser,
          create: async ({ data }: { data: { email: string; role: string; organizationId?: string } }) => {
            state.createdUser = {
              id: "first-user-id",
              email: data.email,
              role: data.role,
              organizationId: data.organizationId ?? "first-org-id",
            };
            return state.createdUser;
          },
        },
      };
      return fn(tx);
    },
  },
}));

vi.mock("@/lib/auth/session", () => ({
  startSession: async () => ({ access: "acc", refresh: "ref" }),
  setAuthCookies: () => {},
}));

import { POST as register } from "../src/app/api/auth/register/route";

afterEach(() => {
  state.existingUser = null;
  state.createdUser = null;
});

describe("first signup behavior", () => {
  it("creates a new organization and makes the first user ADMIN when no users exist", async () => {
    state.existingUser = null;
    const res = await register(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orgName: "First Org",
          email: "founder@first.test",
          password: "Founder-Passw0rd!",
        }),
      }),
      {}
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.user.role).toBe("ADMIN");
    expect(body.data.user.organizationId).toBe("first-org-id");
  });

  it("blocks self-signup without an invite once a user already exists", async () => {
    state.existingUser = { id: "already-here" };
    const res = await register(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orgName: "Rogue Org",
          email: "intruder@evil.test",
          password: "Intruder-Passw0rd!",
        }),
      }),
      {}
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("INVITE_REQUIRED");
  });
});
