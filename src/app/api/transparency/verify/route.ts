import { ApiError, handle, ok } from "@/lib/api";
import { sha256 } from "@/lib/crypto/merkle";
import { verifyAnchorInLatestCheckpoint } from "@/lib/transparency";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const url = new URL(req.url);
  const rawHash = url.searchParams.get("docIdHash")?.trim().toLowerCase() ?? "";
  const rawDocId = url.searchParams.get("documentId")?.trim() ?? "";
  const docIdHash = rawHash || (rawDocId ? sha256(rawDocId) : "");

  if (!/^[0-9a-f]{64}$/.test(docIdHash)) {
    throw new ApiError(400, "BAD_REQUEST", "Provide a valid 64-hex docIdHash or documentId");
  }

  const rawSeq = url.searchParams.get("seq")?.trim();
  let seq: number | undefined;
  if (rawSeq) {
    if (!/^\d+$/.test(rawSeq)) throw new ApiError(400, "BAD_REQUEST", "Invalid seq");
    seq = Number(rawSeq);
  }

  const rawHead = url.searchParams.get("headHash")?.trim().toLowerCase();
  if (rawHead && !/^[0-9a-f]{64}$/.test(rawHead)) {
    throw new ApiError(400, "BAD_REQUEST", "Invalid headHash");
  }

  return ok(await verifyAnchorInLatestCheckpoint({ docIdHash, seq, headHash: rawHead || undefined }));
});
