import { NextResponse } from "next/server";
import { ApiError, handle } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import {
  buildComplianceCsv,
  buildSignedComplianceBundle,
  collectCompliancePayload,
} from "@/lib/compliance-export";
import { logSecurityEvent } from "@/lib/security-events";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "audit:export");
  const url = new URL(req.url);
  const format = (url.searchParams.get("format") || "bundle").toLowerCase();
  const stamp = new Date().toISOString().slice(0, 10);

  if (format === "csv") {
    const payload = await collectCompliancePayload(user.organizationId);
    const csv = buildComplianceCsv(payload);
    await logSecurityEvent({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: "COMPLIANCE_EXPORT_CSV",
      details: { documents: payload.documents.length, auditEntries: payload.auditEntries.length },
    });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="vault-compliance-${stamp}.csv"`,
      },
    });
  }

  if (format === "bundle" || format === "json") {
    const bundle = await buildSignedComplianceBundle(user.organizationId);
    await logSecurityEvent({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: "COMPLIANCE_EXPORT_BUNDLE",
      details: { manifestHash: bundle.manifestHash, documents: bundle.payload.documents.length },
    });
    return new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="vault-compliance-bundle-${stamp}.json"`,
      },
    });
  }

  throw new ApiError(400, "BAD_REQUEST", "format must be csv or bundle");
});
