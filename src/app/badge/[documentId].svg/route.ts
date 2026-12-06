import { db } from "@/lib/db";
import { resolveGenesisFileHash, verifyAuditChain } from "@/lib/crypto/hash-chain";
import type { AuditLogEntryData } from "@/lib/types";

export const dynamic = "force-dynamic";

function badgeSvg(label: string, status: string, color: string): string {
  const leftW = 114;
  const rightW = Math.max(82, status.length * 7 + 20);
  const totalW = leftW + rightW;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="24" role="img" aria-label="${esc(label)}: ${esc(status)}">
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r"><rect width="${totalW}" height="24" rx="4" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftW}" height="24" fill="#0f172a"/>
    <rect x="${leftW}" width="${rightW}" height="24" fill="${color}"/>
    <rect width="${totalW}" height="24" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" font-weight="600">
    <text x="${leftW / 2}" y="16">${esc(label)}</text>
    <text x="${leftW + rightW / 2}" y="16">${esc(status)}</text>
  </g>
</svg>`;
}

export async function GET(_req: Request, { params }: { params: { documentId: string } }) {
  const doc = await db.document.findFirst({
    where: { id: params.documentId, isPublic: true },
    select: {
      id: true,
      fileHash: true,
      metadata: true,
      status: true,
      auditLogEntries: { orderBy: { seq: "asc" } },
      signingRequests: { where: { status: "COMPLETE" }, take: 1, select: { id: true } },
    },
  });

  if (!doc) {
    return new Response(badgeSvg("Verified by Vault", "Not Public", "#64748b"), {
      status: 404,
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  const chain = verifyAuditChain(
    doc.auditLogEntries as unknown as AuditLogEntryData[],
    doc.id,
    resolveGenesisFileHash(doc.fileHash, doc.metadata)
  );

  const status = !chain.isValid
    ? "Tamper Alert"
    : doc.status === "REVOKED"
      ? "Revoked"
      : doc.status === "EXPIRED"
        ? "Expired"
        : doc.status === "EXPIRING"
          ? "Expiring"
          : doc.signingRequests.length > 0
            ? "Signed"
            : "Authentic";
  const color =
    !chain.isValid || doc.status === "REVOKED" || doc.status === "EXPIRED"
      ? "#dc2626"
      : doc.status === "EXPIRING"
        ? "#d97706"
        : "#059669";

  return new Response(badgeSvg("Verified by Vault", status, color), {
    status: 200,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  });
}
