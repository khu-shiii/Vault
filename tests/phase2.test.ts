import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, randomBytes, webcrypto } from "crypto";
import { db } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { buildMerkleTree, chunkBuffer, sha256, verifyMerkleProof } from "../src/lib/crypto/merkle";
import { digestFile, hashLeafBrowser, verifyMerkleProofBrowser } from "../src/lib/crypto/merkle-browser";
import { verifyFilesInBatches } from "../src/lib/verify-client";
import { extractZipEntries } from "../src/lib/zip";
import { verifyCheckpointSignature } from "../src/lib/transparency";
import { POST as login } from "../src/app/api/auth/login/route";
import { GET as getProof } from "../src/app/api/documents/[id]/proof/route";
import { PATCH as patchDoc } from "../src/app/api/documents/[id]/route";
import { POST as verifyHashes } from "../src/app/api/verify/hashes/route";
import { GET as getTransparency } from "../src/app/api/transparency/route";
import { POST as createCheckpoint } from "../src/app/api/transparency/checkpoint/route";
import { GET as verifyAnchor } from "../src/app/api/transparency/verify/route";
import { GET as getBadgeSvg } from "../src/app/badge/[documentId].svg/route";
import { appendAudit } from "../src/lib/audit/append";

const run = randomBytes(4).toString("hex");
const PW = "Test-Passw0rd!";
const email = (n: string) => `${n}-${run}@phase2.test`;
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

/** Builds a minimal uncompressed (STORED=0) PKZIP buffer in memory for testing. */
function makeStoredZip(files: { name: string; content: Buffer }[]): ArrayBuffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 8); // STORED
    lh.writeUInt32LE(f.content.length, 18);
    lh.writeUInt32LE(f.content.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lh, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 10); // STORED
    cd.writeUInt32LE(f.content.length, 20);
    cd.writeUInt32LE(f.content.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(lh, f.content);
    cdParts.push(cd);
    offset += lh.length + f.content.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return ab(Buffer.concat([...localParts, cdBuf, eocd]));
}

let orgA = "";
let orgB = "";
let docId = "";
const docBytes = randomBytes(700 * 1024); // 3 chunks (0, 1, 2)
let adminACookie = "";
let adminBCookie = "";

const origTransparencyKey = process.env.TRANSPARENCY_PRIVATE_KEY;
const origMaxBatch = process.env.MAX_VERIFY_BATCH;

beforeAll(async () => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  const passwordHash = await hashPassword(PW);
  const [a, b] = await Promise.all([
    db.organization.create({ data: { name: `p2-a-${run}` } }),
    db.organization.create({ data: { name: `p2-b-${run}` } }),
  ]);
  orgA = a.id;
  orgB = b.id;

  const [adminA] = await Promise.all([
    db.user.create({ data: { organizationId: orgA, email: email("admin-a"), passwordHash, role: "ADMIN" } }),
    db.user.create({ data: { organizationId: orgB, email: email("admin-b"), passwordHash, role: "ADMIN" } }),
  ]);

  const tree = buildMerkleTree(chunkBuffer(docBytes));
  const doc = await db.document.create({
    data: {
      organizationId: orgA,
      title: `p2-secret-title-${run}.pdf`,
      fileHash: sha256(docBytes),
      merkleRoot: tree.root,
      fileSize: docBytes.length,
      mimeType: "application/pdf",
      merkleBlocks: { create: tree.blocks },
    },
  });
  docId = doc.id;
  await appendAudit(docId, adminA.id, "UPLOAD", { title: doc.title, fileHash: doc.fileHash, merkleRoot: doc.merkleRoot });

  adminACookie = cookieOf(await login(jsonReq("POST", { email: email("admin-a"), password: PW }), {}));
  adminBCookie = cookieOf(await login(jsonReq("POST", { email: email("admin-b"), password: PW }), {}));
});

afterEach(() => {
  process.env.TRANSPARENCY_PRIVATE_KEY = origTransparencyKey;
  process.env.MAX_VERIFY_BATCH = origMaxBatch;
  vi.unstubAllGlobals();
});

describe("selective disclosure proofs", () => {
  it("generates inclusion proofs and rejects tampered blocks or wrong roots", async () => {
    // Org B cannot fetch Org A's proofs
    expect(
      (await getProof(new Request(`http://localhost/api/documents/${docId}/proof?blocks=0`, { headers: { cookie: adminBCookie } }), { params: { id: docId } })).status
    ).toBe(404);

    const res = await getProof(
      new Request(`http://localhost/api/documents/${docId}/proof?blocks=0,2`, { headers: { cookie: adminACookie } }),
      { params: { id: docId } }
    );
    expect(res.status).toBe(200);
    const bundle = (await res.json()).data;
    expect(bundle.proofs).toHaveLength(2);

    const p0 = bundle.proofs[0];
    const p2 = bundle.proofs[1];

    // Server and browser verifiers accept authentic proofs
    expect(verifyMerkleProof(p0.leafHash, p0.proof, bundle.merkleRoot)).toBe(true);
    expect(await verifyMerkleProofBrowser(p0.leafHash, p0.proof, bundle.merkleRoot)).toBe(true);
    expect(await verifyMerkleProofBrowser(p2.leafHash, p2.proof, bundle.merkleRoot)).toBe(true);

    // Raw chunk 0 hashes to p0.leafHash
    const chunk0 = docBytes.subarray(0, 256 * 1024);
    expect(await hashLeafBrowser(new Uint8Array(chunk0))).toBe(p0.leafHash);

    // Tampered chunk fails both leaf hash check and proof verification
    const tamperedChunk = Buffer.from(chunk0);
    tamperedChunk[10] ^= 0xff;
    const tamperedLeaf = await hashLeafBrowser(new Uint8Array(tamperedChunk));
    expect(tamperedLeaf).not.toBe(p0.leafHash);
    expect(await verifyMerkleProofBrowser(tamperedLeaf, p0.proof, bundle.merkleRoot)).toBe(false);
    expect(verifyMerkleProof(tamperedLeaf, p0.proof, bundle.merkleRoot)).toBe(false);
  });
});

describe("bulk verification & batching", () => {
  it("verifies mixed batch, enforces batch cap, and chunks >20 files in browser helper", async () => {
    const validDigest = await digestFile(ab(docBytes));
    const unknownDigest = await digestFile(ab(randomBytes(4096)));

    const res = await verifyHashes(
      jsonReq("POST", {
        items: [
          { name: "authentic.pdf", ...validDigest },
          { name: "unknown.bin", ...unknownDigest },
          { name: "bad.bin", fileHash: "nope", leaves: [] },
        ],
      }),
      {}
    );
    expect(res.status).toBe(200);
    const results = (await res.json()).data.results;
    expect(results).toHaveLength(3);
    expect(results[0].authentic).toBe(true);
    expect(results[1].authentic).toBe(false);
    expect(results[2].state).toBe("error");

    // Batch cap enforced
    process.env.MAX_VERIFY_BATCH = "2";
    const overCap = await verifyHashes(
      jsonReq("POST", {
        items: [
          { name: "1", ...validDigest },
          { name: "2", ...validDigest },
          { name: "3", ...validDigest },
        ],
      }),
      {}
    );
    expect(overCap.status).toBe(400);

    // Client batch helper splits 25 files into 2 requests (20 + 5)
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body)) as { items: { name: string }[] };
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            results: parsed.items.map((i) => ({ name: i.name, authentic: false, state: "unrecognized" })),
          },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const manyFiles = Array.from({ length: 25 }, (_, i) => ({
      name: `file-${i}.bin`,
      buffer: ab(Buffer.from(`content-${i}`)),
    }));
    const batchOut = await verifyFilesInBatches(manyFiles);
    expect(batchOut).toHaveLength(25);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("extracts files from a ZIP archive in-memory", async () => {
    const zipBuf = makeStoredZip([
      { name: "a.txt", content: Buffer.from("hello") },
      { name: "sub/b.txt", content: Buffer.from("world") },
    ]);
    const entries = await extractZipEntries(zipBuf);
    expect(entries.map((e) => e.name)).toEqual(["a.txt", "sub/b.txt"]);
    expect(Buffer.from(entries[0].data).toString("utf8")).toBe("hello");
  });
});

describe("public transparency log & signed checkpoints", () => {
  it("publishes Ed25519-signed daily checkpoint without leaking titles/IDs and verifies anchor inclusion", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" }) as Buffer;
    process.env.TRANSPARENCY_PRIVATE_KEY = pkcs8.toString("base64");

    const cpRes = await createCheckpoint(jsonReq("POST", undefined, adminACookie), {});
    expect(cpRes.status).toBe(201);
    const cp = (await cpRes.json()).data.checkpoint;
    expect(cp.signatureValid).toBe(true);

    // Tampered checkpoint fails signature verification
    expect(verifyCheckpointSignature({ ...cp, merkleRoot: "00".repeat(32) })).toBe(false);

    // Public transparency log exposes docIdHash only (never raw docId or title)
    const logRes = await getTransparency(new Request("http://localhost/api/transparency"), {});
    expect(logRes.status).toBe(200);
    const logText = await logRes.text();
    expect(logText).not.toContain(docId);
    expect(logText).not.toContain(`p2-secret-title-${run}`);
    expect(logText).toContain(sha256(docId));

    // Anchor inclusion verification succeeds
    const verRes = await verifyAnchor(
      new Request(`http://localhost/api/transparency/verify?documentId=${encodeURIComponent(docId)}`),
      {}
    );
    expect(verRes.status).toBe(200);
    const ver = (await verRes.json()).data;
    expect(ver.included).toBe(true);
    expect(ver.proofValid).toBe(true);
    expect(ver.signatureValid).toBe(true);
  });
});

describe("embeddable badge", () => {
  it("hides private documents and serves SVG badge once marked isPublic", async () => {
    const priv = await getBadgeSvg(new Request(`http://localhost/badge/${docId}.svg`), { params: { documentId: docId } });
    expect(priv.status).toBe(404);

    // Other org cannot toggle isPublic
    expect(
      (await patchDoc(jsonReq("PATCH", { isPublic: true }, adminBCookie), { params: { id: docId } })).status
    ).toBe(404);

    const pub = await patchDoc(jsonReq("PATCH", { isPublic: true }, adminACookie), { params: { id: docId } });
    expect(pub.status).toBe(200);

    const svgRes = await getBadgeSvg(new Request(`http://localhost/badge/${docId}.svg`), { params: { documentId: docId } });
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    const svg = await svgRes.text();
    expect(svg).toContain("Verified by Vault");
    expect(svg).toContain("Authentic");
  });
});
