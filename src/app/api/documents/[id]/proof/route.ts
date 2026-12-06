import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";
import { buildMerkleTreeFromLeaves, generateMerkleProof } from "@/lib/crypto/merkle";

export const dynamic = "force-dynamic";

const MAX_PROOF_BLOCKS = 64;

export const GET = handle(async (req, { params }) => {
  const user = await requirePermission(req, "document:read");
  const rawBlocks = new URL(req.url).searchParams.get("blocks")?.trim() ?? "";
  if (!rawBlocks) {
    throw new ApiError(400, "BAD_REQUEST", "blocks query parameter is required (e.g. ?blocks=0,2)");
  }

  const parts = rawBlocks.split(",").map((s) => s.trim()).filter(Boolean);
  const indexes: number[] = [];
  const seen = new Set<number>();
  for (const p of parts) {
    if (!/^\d+$/.test(p)) {
      throw new ApiError(400, "BAD_REQUEST", `Invalid block index "${p}"`);
    }
    const n = Number(p);
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new ApiError(400, "BAD_REQUEST", `Invalid block index "${p}"`);
    }
    if (!seen.has(n)) {
      seen.add(n);
      indexes.push(n);
    }
  }
  if (indexes.length === 0 || indexes.length > MAX_PROOF_BLOCKS) {
    throw new ApiError(400, "BAD_REQUEST", `Select between 1 and ${MAX_PROOF_BLOCKS} block indexes`);
  }

  const doc = await db.document.findFirst({
    where: { id: params.id, organizationId: user.organizationId },
    select: {
      id: true,
      merkleRoot: true,
      merkleBlocks: {
        orderBy: { blockIndex: "asc" },
        select: { blockIndex: true, blockHash: true, chunkSize: true, chunkOffset: true },
      },
    },
  });
  if (!doc) throw new ApiError(404, "NOT_FOUND", "Document not found");
  if (doc.merkleBlocks.length === 0) {
    throw new ApiError(400, "BAD_REQUEST", "Document has no Merkle blocks");
  }

  for (const idx of indexes) {
    if (idx >= doc.merkleBlocks.length) {
      throw new ApiError(400, "BAD_REQUEST", `Block index ${idx} is out of range (0..${doc.merkleBlocks.length - 1})`);
    }
  }

  const tree = buildMerkleTreeFromLeaves(doc.merkleBlocks.map((b) => b.blockHash));
  const proofs = indexes.map((idx) => {
    const blk = doc.merkleBlocks[idx];
    return {
      blockIndex: blk.blockIndex,
      leafHash: blk.blockHash,
      chunkOffset: blk.chunkOffset,
      chunkSize: blk.chunkSize,
      proof: generateMerkleProof(idx, tree.levels),
    };
  });

  return ok({
    documentId: doc.id,
    merkleRoot: doc.merkleRoot,
    totalBlocks: doc.merkleBlocks.length,
    proofs,
  });
});
