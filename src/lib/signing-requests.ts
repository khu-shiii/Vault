import type { Prisma } from "@prisma/client";
import { db } from "./db";

export const SIGNING_REQUEST_INCLUDE = {
  document: { select: { id: true, title: true, merkleRoot: true } },
  createdBy: { select: { id: true, email: true } },
  slots: {
    orderBy: { order: "asc" as const },
    include: {
      signer: { select: { id: true, email: true, role: true } },
      userKey: { select: { id: true, publicKey: true } },
    },
  },
} satisfies Prisma.SigningRequestInclude;

export type SigningRequestWithRelations = Prisma.SigningRequestGetPayload<{
  include: typeof SIGNING_REQUEST_INCLUDE;
}>;

export async function expireStaleSigningRequests(where?: { organizationId?: string; id?: string; documentId?: string }) {
  await db.signingRequest.updateMany({
    where: {
      ...where,
      status: { in: ["PENDING", "PARTIALLY_SIGNED"] },
      deadline: { lte: new Date() },
    },
    data: { status: "EXPIRED" },
  });
}

export function canSlotSignNow(req: SigningRequestWithRelations, signerUserId: string): boolean {
  if (req.status !== "PENDING" && req.status !== "PARTIALLY_SIGNED") return false;
  if (req.deadline && req.deadline <= new Date()) return false;
  const mine = req.slots.find((s) => s.signerUserId === signerUserId);
  if (!mine || mine.status !== "PENDING") return false;
  if (req.mode === "PARALLEL") return true;
  return req.slots.every((s) => s.order >= mine.order || s.status === "SIGNED");
}

export function serializeSigningRequest(req: SigningRequestWithRelations, currentUserId?: string) {
  const signedCount = req.slots.filter((s) => s.status === "SIGNED").length;
  return {
    id: req.id,
    documentId: req.documentId,
    documentTitle: req.document.title,
    merkleRoot: req.merkleRoot,
    mode: req.mode,
    threshold: req.threshold,
    status: req.status,
    deadline: req.deadline ? req.deadline.toISOString() : null,
    createdAt: req.createdAt.toISOString(),
    updatedAt: req.updatedAt.toISOString(),
    createdBy: req.createdBy,
    signedCount,
    canSignNow: currentUserId ? canSlotSignNow(req, currentUserId) : false,
    slots: req.slots.map((s) => ({
      id: s.id,
      signerUserId: s.signerUserId,
      signerEmail: s.signer.email,
      signerRole: s.signer.role,
      order: s.order,
      status: s.status,
      signature: s.signature,
      signedAt: s.signedAt ? s.signedAt.toISOString() : null,
      declinedReason: s.declinedReason,
      publicKey: s.userKey?.publicKey ?? null,
    })),
  };
}
