import { beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomBytes } from "crypto";
import { db } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { ensureOrgDefaultRoles } from "../src/lib/auth/permissions";
import { verifyComplianceBundle } from "../src/lib/compliance-export";
import { isIpAllowed } from "../src/lib/ip-allowlist";
import { POST as login } from "../src/app/api/auth/login/route";
import { GET as listDocs, POST as uploadDoc } from "../src/app/api/documents/route";
import { POST as createRole } from "../src/app/api/roles/route";
import { PATCH as patchRole } from "../src/app/api/roles/[id]/route";
import { PATCH as patchUser } from "../src/app/api/users/[id]/route";
import { PATCH as patchOrgSettings } from "../src/app/api/settings/org/route";
import { GET as getUsage } from "../src/app/api/usage/route";
import { GET as exportCompliance } from "../src/app/api/compliance/export/route";
import { POST as verifyDoc } from "../src/app/api/verify/route";

const run = randomBytes(4).toString("hex");
const PW = "Phase4-Test-Passw0rd!";

const cookieOf = (res: Response) =>
  res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("=")).join("; ");

const jsonReq = (method: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/x", {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

const uploadReq = (cookie: string, content: string, mime = "text/plain") => {
  const form = new FormData();
  form.append("title", `doc-${run}`);
  form.append("file", new File([Buffer.from(content)], "sample.txt", { type: mime }));
  return new Request("http://localhost/api/documents", {
    method: "POST",
    headers: { cookie },
    body: form,
  });
};

let orgId = "";
let adminId = "";
let memberId = "";
let adminCookie = "";
let memberCookie = "";
let transparencyPrivBase64 = "";

beforeAll(async () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  transparencyPrivBase64 = (privateKey.export({ format: "der", type: "pkcs8" }) as Buffer).toString("base64");
  process.env.TRANSPARENCY_PRIVATE_KEY = transparencyPrivBase64;

  const pwHash = await hashPassword(PW);
  const org = await db.organization.create({
    data: { name: `phase4-${run}` },
  });
  orgId = org.id;
  const roles = await ensureOrgDefaultRoles(orgId);
  const adminRole = roles.find((r) => r.name === "ADMIN")!;
  const viewerRole = roles.find((r) => r.name === "VIEWER")!;

  const admin = await db.user.create({
    data: {
      organizationId: orgId,
      email: `admin-${run}@acme-${run}.test`,
      passwordHash: pwHash,
      role: "ADMIN",
      roleId: adminRole.id,
    },
  });
  adminId = admin.id;

  const member = await db.user.create({
    data: {
      organizationId: orgId,
      email: `member-${run}@acme-${run}.test`,
      passwordHash: pwHash,
      role: "VIEWER",
      roleId: viewerRole.id,
    },
  });
  memberId = member.id;

  adminCookie = cookieOf(await login(jsonReq("POST", undefined, { email: admin.email, password: PW }), {}));
  memberCookie = cookieOf(await login(jsonReq("POST", undefined, { email: member.email, password: PW }), {}));
});

describe("custom roles & permission enforcement", () => {
  it("creates a custom role, enforces its permissions, and reflects updates immediately", async () => {
    const createRes = await createRole(
      jsonReq("POST", adminCookie, {
        name: "AUDITOR",
        description: "Can read documents and export compliance",
        permissions: ["document:read", "audit:export"],
      }),
      {}
    );
    expect(createRes.status).toBe(201);
    const { role } = (await createRes.json()).data;

    // Assign AUDITOR to member
    const assignRes = await patchUser(jsonReq("PATCH", adminCookie, { role: "AUDITOR" }), { params: { id: memberId } });
    expect(assignRes.status).toBe(200);

    // Can read documents & export compliance, cannot upload
    expect((await listDocs(jsonReq("GET", memberCookie), {})).status).toBe(200);
    expect((await exportCompliance(jsonReq("GET", memberCookie), {})).status).toBe(200);
    expect((await uploadDoc(uploadReq(memberCookie, "blocked-upload"), {})).status).toBe(403);

    // Revoke audit:export from AUDITOR -> immediate 403
    const patchRes = await patchRole(
      jsonReq("PATCH", adminCookie, { permissions: ["document:read"] }),
      { params: { id: role.id } }
    );
    expect(patchRes.status).toBe(200);
    expect((await exportCompliance(jsonReq("GET", memberCookie), {})).status).toBe(403);
  });
});

describe("IP allowlist enforcement", () => {
  it("matches exact IPs and CIDRs and enforces org allowlist server-side", async () => {
    expect(isIpAllowed("10.20.5.9", ["10.20.0.0/16"])).toBe(true);
    expect(isIpAllowed("10.21.5.9", ["10.20.0.0/16"])).toBe(false);
    expect(isIpAllowed("::ffff:203.0.113.5", ["203.0.113.0/24"])).toBe(true);

    const prevTrust = process.env.TRUST_PROXY;
    process.env.TRUST_PROXY = "true";
    try {
      const setRes = await patchOrgSettings(
        jsonReq("PATCH", adminCookie, { ipAllowlist: ["203.0.113.0/24"] }, { "x-forwarded-for": "203.0.113.10" }),
        {}
      );
      expect(setRes.status).toBe(200);

      const denied = await listDocs(
        jsonReq("GET", memberCookie, undefined, { "x-forwarded-for": "198.51.100.77" }),
        {}
      );
      expect(denied.status).toBe(403);

      const allowed = await listDocs(
        jsonReq("GET", memberCookie, undefined, { "x-forwarded-for": "203.0.113.42" }),
        {}
      );
      expect(allowed.status).toBe(200);

      // Clear allowlist for subsequent tests
      await patchOrgSettings(
        jsonReq("PATCH", adminCookie, { ipAllowlist: [] }, { "x-forwarded-for": "203.0.113.10" }),
        {}
      );
    } finally {
      if (prevTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrust;
    }
  });
});

describe("quotas & compliance bundle verification", () => {
  it("enforces upload and verify quotas and exports verifiable signed bundles", async () => {
    await patchOrgSettings(
      jsonReq("PATCH", adminCookie, { monthlyUploadLimit: 1, monthlyVerifyLimit: 1 }),
      {}
    );

    const content = `phase4-doc-${run}`;
    const up1 = await uploadDoc(uploadReq(adminCookie, content), {});
    expect(up1.status).toBe(201);

    const up2 = await uploadDoc(uploadReq(adminCookie, `${content}-second`), {});
    expect(up2.status).toBe(402);

    const vForm1 = new FormData();
    vForm1.append("file", new File([Buffer.from(content)], "sample.txt", { type: "text/plain" }));
    const v1 = await verifyDoc(new Request("http://localhost/api/verify", { method: "POST", body: vForm1 }), {});
    expect(v1.status).toBe(200);

    const vForm2 = new FormData();
    vForm2.append("file", new File([Buffer.from(content)], "sample.txt", { type: "text/plain" }));
    const v2 = await verifyDoc(new Request("http://localhost/api/verify", { method: "POST", body: vForm2 }), {});
    expect(v2.status).toBe(429);

    const usageRes = await getUsage(jsonReq("GET", adminCookie), {});
    expect(usageRes.status).toBe(200);
    const usageJson = await usageRes.json();
    expect(usageJson.data.usage.current.uploadsCount).toBe(1);
    expect(usageJson.data.usage.current.verificationsCount).toBe(1);
    expect(Number(usageJson.data.usage.current.storageSavedBytes)).toBe(Buffer.byteLength(content));

    // Compliance CSV + signed bundle
    const csvRes = await exportCompliance(new Request("http://localhost/api/compliance/export?format=csv", { headers: { cookie: adminCookie } }), {});
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");

    const bundleRes = await exportCompliance(new Request("http://localhost/api/compliance/export?format=bundle", { headers: { cookie: adminCookie } }), {});
    expect(bundleRes.status).toBe(200);
    const bundle = await bundleRes.json();

    expect(verifyComplianceBundle(bundle)).toMatchObject({ valid: true, manifestMatch: true, signatureValid: true });

    const tampered = structuredClone(bundle);
    tampered.payload.documents[0].title = "tampered-title";
    expect(verifyComplianceBundle(tampered)).toMatchObject({ valid: false, manifestMatch: false });
  });
});
