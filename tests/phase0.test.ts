import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "crypto";
import { db } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { sha256 } from "../src/lib/crypto/merkle";
import { resetRateLimitMemory } from "../src/lib/rate-limit";
import { POST as login } from "../src/app/api/auth/login/route";
import { GET as me } from "../src/app/api/auth/me/route";
import { GET as inspectInvite, POST as register } from "../src/app/api/auth/register/route";
import { GET as listInvites, POST as createInvite } from "../src/app/api/invitations/route";
import { DELETE as deleteInvite } from "../src/app/api/invitations/[id]/route";
import { PATCH as patchUser } from "../src/app/api/users/[id]/route";
import { GET as listDocs, POST as uploadDoc } from "../src/app/api/documents/route";
import { POST as cleanupTokens } from "../src/app/api/cron/cleanup-tokens/route";

const run = randomBytes(4).toString("hex");
const PW = "Test-Passw0rd!";
const email = (n: string) => `${n}-${run}@phase0.test`;

const cookieOf = (res: Response) =>
  res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("=")).join("; ");

const jsonReq = (method: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/x", {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const uploadReq = (cookie: string) => {
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array([1, 2, 3, 4])]), "doc.bin");
  return new Request("http://localhost/api/documents", {
    method: "POST",
    headers: { cookie },
    body: fd,
  });
};

let orgA = "";
let orgB = "";
let adminACookie = "";
let adminBCookie = "";
let signerId = "";
let signerCookie = "";
let viewerId = "";
let viewerCookie = "";
let lockoutEmail = "";

const origTrustProxy = process.env.TRUST_PROXY;
const origIpLimit = process.env.LOGIN_IP_RATE_LIMIT;
const origThreshold = process.env.LOGIN_LOCKOUT_THRESHOLD;
const origCronSecret = process.env.CRON_SECRET;

beforeAll(async () => {
  const passwordHash = await hashPassword(PW);
  const [a, b] = await Promise.all([
    db.organization.create({ data: { name: `p0-a-${run}` } }),
    db.organization.create({ data: { name: `p0-b-${run}` } }),
  ]);
  orgA = a.id;
  orgB = b.id;

  const [, , signer, viewer] = await Promise.all([
    db.user.create({ data: { organizationId: orgA, email: email("admin-a"), passwordHash, role: "ADMIN" } }),
    db.user.create({ data: { organizationId: orgB, email: email("admin-b"), passwordHash, role: "ADMIN" } }),
    db.user.create({ data: { organizationId: orgA, email: email("signer"), passwordHash, role: "SIGNER" } }),
    db.user.create({ data: { organizationId: orgA, email: email("viewer"), passwordHash, role: "VIEWER" } }),
    db.user.create({ data: { organizationId: orgA, email: email("lockout"), passwordHash, role: "VIEWER" } }),
  ]);

  signerId = signer.id;
  viewerId = viewer.id;
  lockoutEmail = email("lockout");

  adminACookie = cookieOf(await login(jsonReq("POST", { email: email("admin-a"), password: PW }), {}));
  adminBCookie = cookieOf(await login(jsonReq("POST", { email: email("admin-b"), password: PW }), {}));
  signerCookie = cookieOf(await login(jsonReq("POST", { email: email("signer"), password: PW }), {}));
  viewerCookie = cookieOf(await login(jsonReq("POST", { email: email("viewer"), password: PW }), {}));
});

afterEach(() => {
  process.env.TRUST_PROXY = origTrustProxy;
  process.env.LOGIN_IP_RATE_LIMIT = origIpLimit;
  process.env.LOGIN_LOCKOUT_THRESHOLD = origThreshold;
  process.env.CRON_SECRET = origCronSecret;
  resetRateLimitMemory();
});

describe("invite-only registration flow", () => {
  it("blocks self-signup without an invite when users exist", async () => {
    const res = await register(
      jsonReq("POST", { orgName: "New Org", email: email("self"), password: PW }),
      {}
    );
    expect(res.status).toBe(403);
  });

  it("admin creates invite, /register?invite=TOKEN validates and consumes it once", async () => {
    // Non-admin cannot create invites.
    expect((await createInvite(jsonReq("POST", { email: email("inv1"), role: "SIGNER" }, signerCookie), {})).status).toBe(403);

    const created = await createInvite(
      jsonReq("POST", { email: email("inv1"), role: "SIGNER" }, adminACookie),
      {}
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    const token: string = createdBody.data.token;
    expect(token).toBeTruthy();

    // Listed without exposing tokenHash.
    const listRes = await listInvites(jsonReq("GET", undefined, adminACookie), {});
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(JSON.stringify(listJson)).not.toContain("tokenHash");
    expect(listJson.data.invitations.some((i: { email: string }) => i.email === email("inv1"))).toBe(true);

    // Inspect invite via GET /api/auth/register?invite=...
    const infoRes = await inspectInvite(
      new Request(`http://localhost/api/auth/register?invite=${encodeURIComponent(token)}`),
      {}
    );
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()).data.invitation;
    expect(info.email).toBe(email("inv1"));
    expect(info.role).toBe("SIGNER");

    // Wrong email for the invite is rejected.
    const mismatchRes = await register(
      jsonReq("POST", { invite: token, email: email("other"), password: PW }),
      {}
    );
    expect(mismatchRes.status).toBe(400);

    // Consuming invite succeeds and joins orgA as SIGNER.
    const regRes = await register(
      jsonReq("POST", { invite: token, email: email("inv1"), password: PW }),
      {}
    );
    expect(regRes.status).toBe(201);
    const regUser = (await regRes.json()).data.user;
    expect(regUser.organizationId).toBe(orgA);
    expect(regUser.role).toBe("SIGNER");

    // Second attempt with the same token fails.
    const replayRes = await register(
      jsonReq("POST", { invite: token, email: email("inv1"), password: PW }),
      {}
    );
    expect(replayRes.status).toBe(400);
  });

  it("rejects expired and revoked invites and enforces org scoping on delete", async () => {
    const expiredToken = randomBytes(16).toString("hex");
    await db.invitation.create({
      data: {
        organizationId: orgA,
        email: email("exp"),
        role: "VIEWER",
        tokenHash: sha256(expiredToken),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    expect(
      (await register(jsonReq("POST", { invite: expiredToken, password: PW }), {})).status
    ).toBe(400);

    const created = await (
      await createInvite(jsonReq("POST", { email: email("rev"), role: "VIEWER" }, adminACookie), {})
    ).json();
    const invId: string = created.data.invitation.id;
    const revToken: string = created.data.token;

    // Org B admin cannot delete Org A's invite.
    expect((await deleteInvite(jsonReq("DELETE", undefined, adminBCookie), { params: { id: invId } })).status).toBe(404);
    expect((await deleteInvite(jsonReq("DELETE", undefined, adminACookie), { params: { id: invId } })).status).toBe(200);
    expect((await register(jsonReq("POST", { invite: revToken, password: PW }), {})).status).toBe(400);
  });
});

describe("immediate role change & account disable across all permissions", () => {
  it("demoted SIGNER loses document:upload immediately with the same JWT", async () => {
    expect((await uploadDoc(uploadReq(signerCookie), {})).status).toBe(201);

    const demote = await patchUser(
      jsonReq("PATCH", { role: "VIEWER" }, adminACookie),
      { params: { id: signerId } }
    );
    expect(demote.status).toBe(200);

    // Same JWT is immediately rejected for document:upload (403) while document:read still works.
    expect((await uploadDoc(uploadReq(signerCookie), {})).status).toBe(403);
    expect((await listDocs(jsonReq("GET", undefined, signerCookie), {})).status).toBe(200);
  });

  it("disabled user loses document:read and /auth/me immediately with the same JWT", async () => {
    expect((await listDocs(jsonReq("GET", undefined, viewerCookie), {})).status).toBe(200);

    const disable = await patchUser(
      jsonReq("PATCH", { disabled: true }, adminACookie),
      { params: { id: viewerId } }
    );
    expect(disable.status).toBe(200);

    expect((await listDocs(jsonReq("GET", undefined, viewerCookie), {})).status).toBe(401);
    expect((await me(jsonReq("GET", undefined, viewerCookie), {})).status).toBe(401);
  });
});

describe("login lockout and per-IP rate limit", () => {
  it("locks out account after repeated failures even for the correct password", async () => {
    process.env.LOGIN_LOCKOUT_THRESHOLD = "3";
    process.env.LOGIN_IP_RATE_LIMIT = "50";
    process.env.TRUST_PROXY = "true";

    for (let i = 0; i < 3; i++) {
      const res = await login(
        jsonReq("POST", { email: lockoutEmail, password: "wrong-password" }, undefined, {
          "x-forwarded-for": `10.0.0.${i + 1}`,
        }),
        {}
      );
      expect(res.status).toBe(401);
    }

    // Even from a brand-new IP with the RIGHT password, the account is temporarily locked.
    const locked = await login(
      jsonReq("POST", { email: lockoutEmail, password: PW }, undefined, {
        "x-forwarded-for": "10.0.0.99",
      }),
      {}
    );
    expect(locked.status).toBe(429);
    expect((await locked.json()).error.code).toBe("ACCOUNT_LOCKED");
  });

  it("enforces per-IP login rate limit across distinct emails", async () => {
    process.env.LOGIN_IP_RATE_LIMIT = "2";
    process.env.TRUST_PROXY = "true";
    const ipHeader = { "x-forwarded-for": "192.0.2.55" };

    expect((await login(jsonReq("POST", { email: "u1@x.test", password: "bad" }, undefined, ipHeader), {})).status).toBe(401);
    expect((await login(jsonReq("POST", { email: "u2@x.test", password: "bad" }, undefined, ipHeader), {})).status).toBe(401);
    const limited = await login(
      jsonReq("POST", { email: "u3@x.test", password: "bad" }, undefined, ipHeader),
      {}
    );
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.code).toBe("RATE_LIMITED");
  });
});

describe("refresh token cleanup endpoint", () => {
  it("requires CRON_SECRET or ADMIN and deletes expired/old-revoked tokens", async () => {
    process.env.CRON_SECRET = "super-cron-secret";

    expect((await cleanupTokens(jsonReq("POST"), {})).status).toBe(401);
    expect((await cleanupTokens(jsonReq("POST", undefined, signerCookie), {})).status).toBe(403);

    const targetUser = await db.user.findUniqueOrThrow({ where: { id: signerId } });
    const expired = await db.refreshToken.create({
      data: {
        userId: targetUser.id,
        tokenHash: sha256(`exp-${randomBytes(8).toString("hex")}`),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const oldRevoked = await db.refreshToken.create({
      data: {
        userId: targetUser.id,
        tokenHash: sha256(`rev-${randomBytes(8).toString("hex")}`),
        expiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: new Date(Date.now() - 3 * 86_400_000),
      },
    });
    const active = await db.refreshToken.create({
      data: {
        userId: targetUser.id,
        tokenHash: sha256(`act-${randomBytes(8).toString("hex")}`),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    const res = await cleanupTokens(
      jsonReq("POST", undefined, undefined, { authorization: "Bearer super-cron-secret" }),
      {}
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.deleted).toBeGreaterThanOrEqual(2);

    expect(await db.refreshToken.findUnique({ where: { id: expired.id } })).toBeNull();
    expect(await db.refreshToken.findUnique({ where: { id: oldRevoked.id } })).toBeNull();
    expect(await db.refreshToken.findUnique({ where: { id: active.id } })).not.toBeNull();
  });
});
