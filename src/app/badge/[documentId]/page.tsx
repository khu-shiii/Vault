import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { resolveGenesisFileHash, verifyAuditChain } from "@/lib/crypto/hash-chain";
import type { AuditLogEntryData } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function PublicBadgePage({ params }: { params: { documentId: string } }) {
  const doc = await db.document.findFirst({
    where: { id: params.documentId, isPublic: true },
    select: {
      id: true,
      title: true,
      merkleRoot: true,
      fileHash: true,
      metadata: true,
      auditLogEntries: { orderBy: { seq: "asc" } },
      signingRequests: { where: { status: "COMPLETE" }, take: 1, select: { id: true } },
    },
  });

  if (!doc) notFound();

  const chain = verifyAuditChain(
    doc.auditLogEntries as unknown as AuditLogEntryData[],
    doc.id,
    resolveGenesisFileHash(doc.fileHash, doc.metadata)
  );

  const status = !chain.isValid
    ? "Tamper Alert"
    : doc.signingRequests.length > 0
      ? "Verified & Signed"
      : "Authentic";

  return (
    <div className="min-h-screen flex items-center justify-center bg-transparent p-2">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4 shadow-sm text-xs space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-slate-900">Verified by Vault</span>
          <span
            className={`px-2 py-0.5 rounded-full font-semibold ${
              chain.isValid ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
            }`}
          >
            {status}
          </span>
        </div>
        <p className="font-medium text-slate-800 truncate">{doc.title}</p>
        <p className="font-mono text-[11px] text-slate-500 truncate">Root: {doc.merkleRoot}</p>
      </div>
    </div>
  );
}
