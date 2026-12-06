import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, webcrypto } from "crypto";
import { db } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { buildMerkleTree, chunkBuffer, sha256 } from "../src/lib/crypto/merkle";
import { digestFile } from "../src/lib/crypto/merkle-browser";
import { appendAudit } from "../src/lib/audit/append";
import { computeDocumentStatus } from "../src/lib/lifecycle";
import {
  notifyOrganization,
  setNotificationProvidersForTest,
  type EmailMessage,
} from "../src/lib/notifications";
import { expireDocumentsJob, integritySweepJob, sendExpiryRemindersJob } from "../src/lib/jobs";
import { ingestFromConnector, type StorageConnector } from "../src/lib/connectors/types";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as createRule } from "../src/app/api/alert-rules/route";
import { PATCH as patchMonitoring } from "../src/app/api/settings/monitoring/route";
import { POST as verifyHashes } from "../src/app/api/verify/hashes/route";
import { GET as runCronJobs } from "../src/app/api/cron/jobs/route";
import { GET as getStream } from "../src/app/api/stream/route";
import { GET as getBadgeSvg } from "../src/app/badge/[documentId].svg/route";

const run = randomBytes(4).toString("hex");
const PW = "Test-Passw0rd!";
const email = (n: string) => `${n}-${run}@phase3.test`;
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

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

let orgId = "";
let adminId = "";
let adminCookie = "";
let docId = "";
const docBytes = randomBytes(300 * 1024);

const sentEmails: EmailMessage[] = [];
const sentSlacks: { webhookUrl: string; text: string }[] = [];

const origCronSecret = process.env.CRON_SECRET;

beforeAll(async () => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  const passwordHash = await hashPassword(PW);
  const org = await db.organization.create({
    data: { name: `p3-${run}`, expiringWindowDays: 7, reminderOffsetsDays: [7, 1] },
  });
  orgId = org.id;

  const admin = await db.user.create({
    data: { organizationId: orgId, email: email("admin"), passwordHash, role: "ADMIN" },
  });
  adminId = admin.id;
  adminCookie = cookieOf(await login(jsonReq("POST", { email: email("admin"), password: PW }), {}));

  const tree = buildMerkleTree(chunkBuffer(docBytes));
  const doc = await db.document.create({
    data: {
      organizationId: orgId,
      title: `p3-doc-${run}.pdf`,
      fileHash: sha256(docBytes),
      merkleRoot: tree.root,
      fileSize: docBytes.length,
      mimeType: "application/pdf",
      isPublic: true,
      merkleBlocks: { create: tree.blocks },
    },
  });
  docId = doc.id;
  await appendAudit(docId, adminId, "UPLOAD", { title: doc.title, fileHash: doc.fileHash, merkleRoot: doc.merkleRoot });
});

afterEach(() => {
  setNotificationProvidersForTest({});
  sentEmails.length = 0;
  sentSlacks.length = 0;
  process.env.CRON_SECRET = origCronSecret;
});

function installMockProviders() {
  setNotificationProvidersForTest({
    email: {
      async send(msg) {
        sentEmails.push(msg);
      },
    },
    slack: {
      async send(webhookUrl, text) {
        sentSlacks.push({ webhookUrl, text });
      },
    },
  });
}

describe("notifications & monitoring settings", () => {
  it("dispatches email and Slack for enabled events and skips disabled events", async () => {
    installMockProviders();

    const save = await patchMonitoring(
      jsonReq(
        "PATCH",
        {
          notifications: {
            emailEnabled: true,
            emailRecipients: ["sec@phase3.test"],
            slackEnabled: true,
            slackWebhookUrl: "https://hooks.slack.com/services/T00/B00/XXX",
            events: {
              upload: false,
              failed_verification: true,
              tamper_alert: true,
              expiry: true,
            },
          },
        },
        adminCookie
      ),
      {}
    );
    expect(save.status).toBe(200);

    // Disabled event -> neither sent
    const skipped = await notifyOrganization(orgId, "upload", { subject: "S", text: "T" });
    expect(skipped).toEqual({ emailSent: false, slackSent: false });
    expect(sentEmails).toHaveLength(0);

    // Enabled event -> both sent
    const sent = await notifyOrganization(orgId, "tamper_alert", { subject: "Tamper", text: "Broken" });
    expect(sent).toEqual({ emailSent: true, slackSent: true });
    expect(sentEmails[0].to).toEqual(["sec@phase3.test"]);
    expect(sentSlacks[0].text).toContain("Tamper");
  });
});

describe("lifecycle, expiry reminders & scheduled jobs", () => {
  it("computes statuses, expires documents, sends reminders once, and detects tampering", async () => {
    installMockProviders();
    process.env.CRON_SECRET = "cron-phase3-secret";

    expect(computeDocumentStatus({ expiresAt: null, revokedAt: null })).toBe("ACTIVE");
    expect(computeDocumentStatus({ expiresAt: new Date(Date.now() + 2 * 86_400_000), revokedAt: null }, 7)).toBe("EXPIRING");
    expect(computeDocumentStatus({ expiresAt: new Date(Date.now() - 1000), revokedAt: null })).toBe("EXPIRED");
    expect(computeDocumentStatus({ expiresAt: null, revokedAt: new Date() })).toBe("REVOKED");

    // Create an expiring-soon doc (3 days left) and an already-expired doc
    const soonDoc = await db.document.create({
      data: {
        organizationId: orgId,
        title: "soon.pdf",
        fileHash: sha256("soon"),
        merkleRoot: sha256("soon-root"),
        fileSize: 4,
        expiresAt: new Date(Date.now() + 3 * 86_400_000),
      },
    });
    const pastDoc = await db.document.create({
      data: {
        organizationId: orgId,
        title: "past.pdf",
        fileHash: sha256("past"),
        merkleRoot: sha256("past-root"),
        fileSize: 4,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const exp = await expireDocumentsJob();
    expect(exp.expired).toBeGreaterThanOrEqual(1);
    expect((await db.document.findUniqueOrThrow({ where: { id: soonDoc.id } })).status).toBe("EXPIRING");
    expect((await db.document.findUniqueOrThrow({ where: { id: pastDoc.id } })).status).toBe("EXPIRED");

    // Reminder job sends once for offset 7, then skips on second run
    const r1 = await sendExpiryRemindersJob();
    expect(r1.sent).toBeGreaterThanOrEqual(1);
    const emailCountAfterFirst = sentEmails.length;
    await sendExpiryRemindersJob();
    expect(sentEmails.length).toBe(emailCountAfterFirst);

    // Tamper pastDoc's merkleRoot -> integritySweepJob creates TamperAlert
    await db.merkleBlock.create({
      data: { documentId: pastDoc.id, blockIndex: 0, blockHash: sha256("real-block"), chunkSize: 4, chunkOffset: 0 },
    });
    const sweep = await integritySweepJob();
    expect(sweep.alertsCreated).toBeGreaterThanOrEqual(1);
    const alert = await db.tamperAlert.findFirst({ where: { documentId: pastDoc.id } });
    expect(alert).not.toBeNull();

    // Cron endpoint requires secret or admin
    expect((await runCronJobs(new Request("http://localhost/api/cron/jobs"), {})).status).toBe(401);
    expect(
      (
        await runCronJobs(
          new Request("http://localhost/api/cron/jobs", {
            headers: { authorization: "Bearer cron-phase3-secret" },
          }),
          {}
        )
      ).status
    ).toBe(200);

    // Badge reflects EXPIRED status when doc is public & expired
    await db.document.update({ where: { id: pastDoc.id }, data: { isPublic: true } });
    await appendAudit(pastDoc.id, adminId, "UPLOAD", { title: "past.pdf" });
    const badgeSvg = await (await getBadgeSvg(new Request(`http://localhost/badge/${pastDoc.id}.svg`), { params: { documentId: pastDoc.id } })).text();
    expect(badgeSvg).toContain("Expired");
  });
});

describe("alert rule evaluation on failed verifications", () => {
  it("triggers AlertEvent and notification when failed verifications exceed rule threshold", async () => {
    installMockProviders();

    const ruleRes = await createRule(
      jsonReq("POST", { name: "Repeated failed checks", threshold: 2, windowMinutes: 15 }, adminCookie),
      {}
    );
    expect(ruleRes.status).toBe(201);

    // Build a tampered candidate matching docId
    const tampered = Buffer.from(docBytes);
    tampered[0] ^= 0xff;
    const digest = await digestFile(ab(tampered));

    for (let i = 0; i < 3; i++) {
      const res = await verifyHashes(
        jsonReq("POST", { ...digest, documentId: docId }),
        {}
      );
      expect(res.status).toBe(200);
    }

    const alerts = await db.alertEvent.findMany({ where: { organizationId: orgId } });
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    expect(sentEmails.some((e) => e.subject.includes("Repeated failed checks"))).toBe(true);
    expect(sentSlacks.some((s) => s.text.includes("Repeated failed checks"))).toBe(true);
  });
});

describe("SSE stream & storage connector", () => {
  it("requires auth for /api/stream and returns text/event-stream", async () => {
    expect((await getStream(new Request("http://localhost/api/stream"), {})).status).toBe(401);
    const res = await getStream(new Request("http://localhost/api/stream", { headers: { cookie: adminCookie } }), {});
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await res.body?.cancel();
  });

  it("ingests objects from a StorageConnector by streaming hashes only", async () => {
    const payload = Buffer.from("s3-streamed-document-content");
    const mockConnector: StorageConnector = {
      name: "s3",
      async listObjects() {
        return [{ key: "contracts/2026/nda.txt", size: payload.length, contentType: "text/plain" }];
      },
      async openStream() {
        return new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(payload));
            controller.close();
          },
        });
      },
    };

    const first = await ingestFromConnector(mockConnector, { organizationId: orgId, actorId: adminId });
    expect(first).toEqual({ ingested: 1, skipped: 0 });

    // Re-running skips identical object
    const second = await ingestFromConnector(mockConnector, { organizationId: orgId, actorId: adminId });
    expect(second).toEqual({ ingested: 0, skipped: 1 });
  });
});
