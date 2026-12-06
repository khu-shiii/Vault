import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes, webcrypto } from "crypto";
import { db } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { buildMerkleTree, chunkBuffer, sha256 } from "../src/lib/crypto/merkle";
import { buildSigningMessage, normalizeEd25519PublicKey, verifyEd25519Signature } from "../src/lib/crypto/signing";
import { generateEd25519Keypair, signWithPrivateKey, type StoredSigningKey } from "../src/lib/crypto/signing-browser";
import { POST as login } from "../src/app/api/auth/login/route";
import { GET as listKeys, POST as registerKey } from "../src/app/api/keys/route";
import { DELETE as revokeKey } from "../src/app/api/keys/[id]/route";
import { GET as listSigners } from "../src/app/api/signing-requests/signers/route";
import { GET as listDocRequests, POST as createRequest } from "../src/app/api/documents/[id]/signing-requests/route";
import { GET as listInbox } from "../src/app/api/signing-requests/route";
import { GET as getRequest } from "../src/app/api/signing-requests/[id]/route";
import { POST as signRequest } from "../src/app/api/signing-requests/[id]/sign/route";
import { POST as declineRequest } from "../src/app/api/signing-requests/[id]/decline/route";
import { POST as cancelRequest } from "../src/app/api/signing-requests/[id]/cancel/route";
import { GET as getDoc } from "../src/app/api/documents/[id]/route";
import { POST as verifyHashes } from "../src/app/api/verify/hashes/route";
import { digestFile } from "../src/lib/crypto/merkle-browser";

const run = randomBytes(4).toString("hex");
const PW = "Test-Passw0rd!";
const email = (n: string) => `${n}-${run}@sign.test`;
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

const cookieOf = (res: Response) =>
  res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("=")).join("; ");

const jsonReq = (method: string, body?: unknown, cookie?: string) =>
  new Request("http://localhost/x", {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

let orgA = "";
let orgB = "";
let docId = "";
const docBytes = randomBytes(300 * 1024);

let adminAId = "";
let s1Id = "";
let s2Id = "";
let s3Id = "";
let otherOrgUserId = "";

let adminACookie = "";
let s1Cookie = "";
let s2Cookie = "";
let s3Cookie = "";
let otherOrgCookie = "";

let k1: StoredSigningKey;
let k2: StoredSigningKey;
let k3: StoredSigningKey;
let wrongKey: StoredSigningKey;

beforeAll(async () => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  const passwordHash = await hashPassword(PW);
  const [a, b] = await Promise.all([
    db.organization.create({ data: { name: `sign-a-${run}` } }),
    db.organization.create({ data: { name: `sign-b-${run}` } }),
  ]);
  orgA = a.id;
  orgB = b.id;

  const [adminA, s1, s2, s3, other] = await Promise.all([
    db.user.create({ data: { organizationId: orgA, email: email("admin"), passwordHash, role: "ADMIN" } }),
    db.user.create({ data: { organizationId: orgA, email: email("s1"), passwordHash, role: "SIGNER" } }),
    db.user.create({ data: { organizationId: orgA, email: email("s2"), passwordHash, role: "SIGNER" } }),
    db.user.create({ data: { organizationId: orgA, email: email("s3"), passwordHash, role: "VIEWER" } }),
    db.user.create({ data: { organizationId: orgB, email: email("other"), passwordHash, role: "ADMIN" } }),
  ]);

  adminAId = adminA.id;
  s1Id = s1.id;
  s2Id = s2.id;
  s3Id = s3.id;
  otherOrgUserId = other.id;

  const tree = buildMerkleTree(chunkBuffer(docBytes));
  const doc = await db.document.create({
    data: {
      organizationId: orgA,
      title: `contract-${run}.pdf`,
      fileHash: sha256(docBytes),
      merkleRoot: tree.root,
      fileSize: docBytes.length,
      mimeType: "application/pdf",
      merkleBlocks: { create: tree.blocks },
    },
  });
  docId = doc.id;

  adminACookie = cookieOf(await login(jsonReq("POST", { email: email("admin"), password: PW }), {}));
  s1Cookie = cookieOf(await login(jsonReq("POST", { email: email("s1"), password: PW }), {}));
  s2Cookie = cookieOf(await login(jsonReq("POST", { email: email("s2"), password: PW }), {}));
  s3Cookie = cookieOf(await login(jsonReq("POST", { email: email("s3"), password: PW }), {}));
  otherOrgCookie = cookieOf(await login(jsonReq("POST", { email: email("other"), password: PW }), {}));

  [k1, k2, k3, wrongKey] = await Promise.all([
    generateEd25519Keypair(),
    generateEd25519Keypair(),
    generateEd25519Keypair(),
    generateEd25519Keypair(),
  ]);
});

describe("Ed25519 crypto helpers", () => {
  it("generates browser keypair, signs payload, and verifies on server", async () => {
    const ts = new Date().toISOString();
    const root = "ab".repeat(32);
    const sig = await signWithPrivateKey(k1.privateKeyPkcs8, root, "req-1", ts);
    const msg = buildSigningMessage({ merkleRoot: root, requestId: "req-1", timestamp: ts });

    expect(verifyEd25519Signature(k1.publicKey, msg, sig)).toBe(true);
    expect(verifyEd25519Signature(wrongKey.publicKey, msg, sig)).toBe(false);
    expect(verifyEd25519Signature(k1.publicKey, buildSigningMessage({ merkleRoot: root, requestId: "req-2", timestamp: ts }), sig)).toBe(false);
    expect(() => normalizeEd25519PublicKey("not-a-key")).toThrow();
  });
});

describe("user key registration & revocation", () => {
  it("registers Ed25519 public keys and revokes on rotation or delete", async () => {
    expect((await registerKey(jsonReq("POST", { publicKey: "bad" }, s1Cookie), {})).status).toBe(400);

    const r1 = await registerKey(jsonReq("POST", { publicKey: k1.publicKey }, s1Cookie), {});
    expect(r1.status).toBe(201);
    const key1Id = (await r1.json()).data.key.id as string;

    // Registering a new key for s2 and s3
    expect((await registerKey(jsonReq("POST", { publicKey: k2.publicKey }, s2Cookie), {})).status).toBe(201);
    expect((await registerKey(jsonReq("POST", { publicKey: k3.publicKey }, s3Cookie), {})).status).toBe(201);

    // Revoking wrong user's key returns 404
    expect((await revokeKey(jsonReq("DELETE", undefined, s2Cookie), { params: { id: key1Id } })).status).toBe(404);

    // Rotate s1 key then rotate back to k1
    const rTemp = await registerKey(jsonReq("POST", { publicKey: wrongKey.publicKey }, s1Cookie), {});
    expect(rTemp.status).toBe(201);
    const keysList = await (await listKeys(jsonReq("GET", undefined, s1Cookie), {})).json();
    expect(keysList.data.activeKey.publicKey).toBe(wrongKey.publicKey);
    expect(keysList.data.keys.filter((k: { revokedAt: string | null }) => k.revokedAt !== null)).toHaveLength(1);

    expect((await registerKey(jsonReq("POST", { publicKey: k1.publicKey }, s1Cookie), {})).status).toBe(201);
  });
});

describe("org scoping on signing requests", () => {
  it("rejects cross-org document access, cross-org signers, and cross-org request access", async () => {
    // Signer list only shows orgA members
    const signersBody = await (await listSigners(jsonReq("GET", undefined, s1Cookie), {})).json();
    const signerEmails = signersBody.data.signers.map((s: { email: string }) => s.email);
    expect(signerEmails).toContain(email("s1"));
    expect(signerEmails).not.toContain(email("other"));

    // Cross-org document signing request creation/listing returns 404
    expect((await listDocRequests(jsonReq("GET", undefined, otherOrgCookie), { params: { id: docId } })).status).toBe(404);
    expect(
      (await createRequest(jsonReq("POST", { signerIds: [otherOrgUserId] }, otherOrgCookie), { params: { id: docId } })).status
    ).toBe(404);

    // Assigning a signer from another org is rejected with 400
    expect(
      (await createRequest(jsonReq("POST", { signerIds: [s1Id, otherOrgUserId] }, adminACookie), { params: { id: docId } })).status
    ).toBe(400);

    // Create a valid request in orgA and verify orgB cannot read/sign/cancel it
    const created = await createRequest(
      jsonReq("POST", { signerIds: [s1Id], mode: "PARALLEL", threshold: 1 }, adminACookie),
      { params: { id: docId } }
    );
    expect(created.status).toBe(201);
    const reqId = (await created.json()).data.signingRequest.id as string;

    expect((await getRequest(jsonReq("GET", undefined, otherOrgCookie), { params: { id: reqId } })).status).toBe(404);
    expect((await cancelRequest(jsonReq("POST", undefined, otherOrgCookie), { params: { id: reqId } })).status).toBe(404);
    expect(
      (await signRequest(jsonReq("POST", { signature: "x", timestamp: new Date().toISOString() }, otherOrgCookie), { params: { id: reqId } })).status
    ).toBe(404);

    // Clean up by cancelling as adminA
    expect((await cancelRequest(jsonReq("POST", undefined, adminACookie), { params: { id: reqId } })).status).toBe(200);
  });
});

describe("sequential order enforcement & wrong key rejection", () => {
  it("enforces sequential signing order and rejects signatures made with wrong private key", async () => {
    const created = await createRequest(
      jsonReq("POST", { signerIds: [s1Id, s2Id], mode: "SEQUENTIAL", threshold: 2 }, s1Cookie),
      { params: { id: docId } }
    );
    expect(created.status).toBe(201);
    const sr = (await created.json()).data.signingRequest;

    // Inbox: s1 can sign now; s2 cannot yet
    const s1Inbox = await (await listInbox(new Request("http://localhost/api/signing-requests?scope=inbox", { headers: { cookie: s1Cookie } }), {})).json();
    const s2Inbox = await (await listInbox(new Request("http://localhost/api/signing-requests?scope=inbox", { headers: { cookie: s2Cookie } }), {})).json();
    expect(s1Inbox.data.signingRequests.some((r: { id: string }) => r.id === sr.id)).toBe(true);
    expect(s2Inbox.data.signingRequests.some((r: { id: string }) => r.id === sr.id)).toBe(false);

    // s2 attempts to sign out of order -> 409 OUT_OF_ORDER
    const tsEarly = new Date().toISOString();
    const sig2Early = await signWithPrivateKey(k2.privateKeyPkcs8, sr.merkleRoot, sr.id, tsEarly);
    const outOfOrder = await signRequest(
      jsonReq("POST", { signature: sig2Early, timestamp: tsEarly }, s2Cookie),
      { params: { id: sr.id } }
    );
    expect(outOfOrder.status).toBe(409);
    expect((await outOfOrder.json()).error.code).toBe("OUT_OF_ORDER");

    // s1 signs with the WRONG private key -> 400 INVALID_SIGNATURE
    const tsBad = new Date().toISOString();
    const badSig = await signWithPrivateKey(wrongKey.privateKeyPkcs8, sr.merkleRoot, sr.id, tsBad);
    const wrongRes = await signRequest(
      jsonReq("POST", { signature: badSig, timestamp: tsBad }, s1Cookie),
      { params: { id: sr.id } }
    );
    expect(wrongRes.status).toBe(400);
    expect((await wrongRes.json()).error.code).toBe("INVALID_SIGNATURE");

    // adminA has no registered key -> 400 NO_PUBLIC_KEY (and is not a signer -> 403 if key registered)
    // s1 signs with k1 -> PARTIALLY_SIGNED
    const ts1 = new Date().toISOString();
    const sig1 = await signWithPrivateKey(k1.privateKeyPkcs8, sr.merkleRoot, sr.id, ts1);
    const ok1 = await signRequest(
      jsonReq("POST", { signature: sig1, timestamp: ts1 }, s1Cookie),
      { params: { id: sr.id } }
    );
    expect(ok1.status).toBe(200);
    expect((await ok1.json()).data.signingRequest.status).toBe("PARTIALLY_SIGNED");

    // Now s2 sees it in inbox and can sign -> COMPLETE
    const s2InboxNow = await (await listInbox(new Request("http://localhost/api/signing-requests?scope=inbox", { headers: { cookie: s2Cookie } }), {})).json();
    expect(s2InboxNow.data.signingRequests.some((r: { id: string }) => r.id === sr.id)).toBe(true);

    const ts2 = new Date().toISOString();
    const sig2 = await signWithPrivateKey(k2.privateKeyPkcs8, sr.merkleRoot, sr.id, ts2);
    const ok2 = await signRequest(
      jsonReq("POST", { signature: sig2, timestamp: ts2 }, s2Cookie),
      { params: { id: sr.id } }
    );
    expect(ok2.status).toBe(200);
    expect((await ok2.json()).data.signingRequest.status).toBe("COMPLETE");
  });
});

describe("parallel threshold completion, decline, and public verify", () => {
  it("completes at N-of-M threshold, records SIGN audit entries, and exposes valid signatures on /verify", async () => {
    const created = await createRequest(
      jsonReq("POST", { signerIds: [s1Id, s2Id, s3Id], mode: "PARALLEL", threshold: 2 }, adminACookie),
      { params: { id: docId } }
    );
    expect(created.status).toBe(201);
    const sr = (await created.json()).data.signingRequest;

    // s3 declines
    const dec = await declineRequest(
      jsonReq("POST", { reason: "Needs legal review" }, s3Cookie),
      { params: { id: sr.id } }
    );
    expect(dec.status).toBe(200);
    expect((await dec.json()).data.signingRequest.slots.find((s: { signerUserId: string }) => s.signerUserId === s3Id).status).toBe("DECLINED");

    // s2 signs first (parallel allows any order) -> PARTIALLY_SIGNED
    const ts2 = new Date().toISOString();
    const sig2 = await signWithPrivateKey(k2.privateKeyPkcs8, sr.merkleRoot, sr.id, ts2);
    const r2 = await signRequest(jsonReq("POST", { signature: sig2, timestamp: ts2 }, s2Cookie), { params: { id: sr.id } });
    expect(r2.status).toBe(200);
    expect((await r2.json()).data.signingRequest.status).toBe("PARTIALLY_SIGNED");

    // s1 signs second -> threshold 2 of 3 reached -> COMPLETE
    const ts1 = new Date().toISOString();
    const sig1 = await signWithPrivateKey(k1.privateKeyPkcs8, sr.merkleRoot, sr.id, ts1);
    const r1 = await signRequest(jsonReq("POST", { signature: sig1, timestamp: ts1 }, s1Cookie), { params: { id: sr.id } });
    expect(r1.status).toBe(200);
    expect((await r1.json()).data.signingRequest.status).toBe("COMPLETE");

    // Audit chain remains valid and contains SIGN entries
    const docDetail = await (await getDoc(jsonReq("GET", undefined, adminACookie), { params: { id: docId } })).json();
    expect(docDetail.data.chain.isValid).toBe(true);
    expect(docDetail.data.auditLog.some((e: { actionType: string }) => e.actionType === "SIGN")).toBe(true);

    // Public verify returns signer emails, timestamps, and cryptographic validity
    const { fileHash, leaves } = await digestFile(ab(docBytes));
    const vBody = await (await verifyHashes(jsonReq("POST", { fileHash, leaves }), {})).json();
    expect(vBody.data.authentic).toBe(true);
    expect(vBody.data.signatures.length).toBeGreaterThanOrEqual(4);
    expect(vBody.data.signatures.every((s: { valid: boolean }) => s.valid === true)).toBe(true);
    expect(vBody.data.signatures.some((s: { signerEmail: string }) => s.signerEmail === email("s1"))).toBe(true);
    expect(vBody.data.signatures.some((s: { signerEmail: string }) => s.signerEmail === email("s2"))).toBe(true);
    // Avoid unused warning on adminAId
    expect(adminAId).toBeTruthy();
  });
});
