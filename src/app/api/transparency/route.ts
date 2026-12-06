import { handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { listRecentChainHeads, verifyCheckpointSignature } from "@/lib/transparency";

export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  const [recentHeads, checkpoints] = await Promise.all([
    listRecentChainHeads(50),
    db.transparencyCheckpoint.findMany({
      orderBy: { day: "desc" },
      take: 30,
    }),
  ]);

  const mapped = checkpoints.map((cp) => ({
    id: cp.id,
    day: cp.day,
    merkleRoot: cp.merkleRoot,
    entryCount: cp.entryCount,
    signature: cp.signature,
    publicKey: cp.publicKey,
    signatureValid: verifyCheckpointSignature(cp),
    createdAt: cp.createdAt.toISOString(),
  }));

  return ok({
    recentHeads,
    latestCheckpoint: mapped[0] ?? null,
    checkpoints: mapped,
  });
});
