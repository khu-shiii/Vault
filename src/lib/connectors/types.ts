import { createHash } from "crypto";
import { db } from "../db";
import { appendAudit } from "../audit/append";
import { buildMerkleTreeFromLeaves, CHUNK_SIZE, hashLeaf } from "../crypto/merkle";
import { computeDocumentStatus } from "../lifecycle";

export interface StorageObjectMeta {
  key: string;
  size: number;
  contentType?: string;
}

/** Connector interface for external object storage (S3, Google Drive, Dropbox). */
export interface StorageConnector {
  readonly name: string;
  listObjects(prefix?: string): Promise<StorageObjectMeta[]>;
  openStream(key: string): Promise<ReadableStream<Uint8Array>>;
}

/** Streams an object in 256 KB chunks, computing SHA-256 + Merkle leaves without buffering the whole file. */
export async function hashStream(stream: ReadableStream<Uint8Array>) {
  const fileHasher = createHash("sha256");
  const leaves: string[] = [];
  const chunkSizes: number[] = [];

  let pending = Buffer.alloc(0);
  let totalBytes = 0;

  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    const buf = Buffer.from(value);
    fileHasher.update(buf);
    totalBytes += buf.length;
    pending = pending.length === 0 ? buf : Buffer.concat([pending, buf]);

    while (pending.length >= CHUNK_SIZE) {
      const slice = pending.subarray(0, CHUNK_SIZE);
      leaves.push(hashLeaf(slice));
      chunkSizes.push(slice.length);
      pending = pending.subarray(CHUNK_SIZE);
    }
  }

  if (pending.length > 0 || leaves.length === 0) {
    leaves.push(hashLeaf(pending));
    chunkSizes.push(pending.length);
  }

  const tree = buildMerkleTreeFromLeaves(leaves, chunkSizes);
  return {
    fileHash: fileHasher.digest("hex"),
    merkleRoot: tree.root,
    fileSize: totalBytes,
    blocks: tree.blocks,
  };
}

/** Auto-attests new objects from a StorageConnector; skips already-attested identical roots. */
export async function ingestFromConnector(
  connector: StorageConnector,
  opts: { organizationId: string; actorId: string; prefix?: string }
): Promise<{ ingested: number; skipped: number }> {
  const objects = await connector.listObjects(opts.prefix);
  const org = await db.organization.findUnique({
    where: { id: opts.organizationId },
    select: { retentionDays: true, expiringWindowDays: true },
  });

  let ingested = 0;
  let skipped = 0;

  for (const obj of objects) {
    const stream = await connector.openStream(obj.key);
    const digest = await hashStream(stream);

    const exists = await db.document.findFirst({
      where: {
        organizationId: opts.organizationId,
        fileHash: digest.fileHash,
        merkleRoot: digest.merkleRoot,
      },
      select: { id: true },
    });
    if (exists) {
      skipped += 1;
      continue;
    }

    const expiresAt =
      org?.retentionDays && org.retentionDays > 0
        ? new Date(Date.now() + org.retentionDays * 86_400_000)
        : null;
    const status = computeDocumentStatus({ expiresAt, revokedAt: null }, org?.expiringWindowDays ?? 7);

    const doc = await db.document.create({
      data: {
        organizationId: opts.organizationId,
        title: obj.key.split("/").pop()?.slice(0, 255) || obj.key.slice(0, 255),
        fileHash: digest.fileHash,
        merkleRoot: digest.merkleRoot,
        fileSize: digest.fileSize,
        mimeType: obj.contentType || "application/octet-stream",
        expiresAt,
        status,
        metadata: { source: connector.name, key: obj.key },
        merkleBlocks: { create: digest.blocks },
      },
    });

    await appendAudit(doc.id, opts.actorId, "UPLOAD", {
      source: connector.name,
      key: obj.key,
      fileHash: digest.fileHash,
      merkleRoot: digest.merkleRoot,
    });
    ingested += 1;
  }

  return { ingested, skipped };
}
