import { sign } from "crypto";
import { ApiError } from "./api";
import { sha256 } from "./crypto/merkle";
import { verifyEd25519Signature } from "./crypto/signing";
import { db } from "./db";
import { parseServerEd25519PrivateKey } from "./transparency";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export interface CompliancePayload {
  exportedAt: string;
  organization: { id: string; name: string; plan: string };
  documents: {
    id: string;
    title: string;
    fileHash: string;
    merkleRoot: string;
    fileSize: number;
    mimeType: string;
    status: string;
    isPublic: boolean;
    expiresAt: string | null;
    revokedAt: string | null;
    createdAt: string;
  }[];
  auditEntries: {
    id: string;
    documentId: string;
    seq: number;
    actionType: string;
    actorEmail: string | null;
    timestamp: string;
    payloadData: unknown;
    previousHash: string;
    currentHash: string;
  }[];
  signatures: {
    requestId: string;
    documentId: string;
    mode: string;
    status: string;
    merkleRoot: string;
    signerEmail: string;
    slotStatus: string;
    signature: string | null;
    signedAt: string | null;
    publicKey: string | null;
  }[];
  securityEvents: {
    id: string;
    action: string;
    actorEmail: string | null;
    targetEmail: string | null;
    details: unknown;
    createdAt: string;
  }[];
}

export interface SignedComplianceBundle {
  version: 1;
  algorithm: "Ed25519";
  manifestHash: string;
  signature: string;
  publicKey: string;
  payload: CompliancePayload;
}

export async function collectCompliancePayload(organizationId: string): Promise<CompliancePayload> {
  const [org, documents, auditRows, signingRequests, securityRows] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, plan: true },
    }),
    db.document.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        title: true,
        fileHash: true,
        merkleRoot: true,
        fileSize: true,
        mimeType: true,
        status: true,
        isPublic: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    }),
    db.auditLogEntry.findMany({
      where: { document: { organizationId } },
      orderBy: [{ documentId: "asc" }, { seq: "asc" }],
      select: {
        id: true,
        documentId: true,
        seq: true,
        actionType: true,
        timestamp: true,
        payloadData: true,
        previousHash: true,
        currentHash: true,
        actor: { select: { email: true } },
      },
    }),
    db.signingRequest.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      include: {
        slots: {
          orderBy: { order: "asc" },
          include: {
            signer: { select: { email: true } },
            userKey: { select: { publicKey: true } },
          },
        },
      },
    }),
    db.securityEvent.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      include: {
        actor: { select: { email: true } },
        target: { select: { email: true } },
      },
    }),
  ]);

  if (!org) throw new ApiError(404, "NOT_FOUND", "Organization not found");

  const signatures = signingRequests.flatMap((req) =>
    req.slots.map((slot) => ({
      requestId: req.id,
      documentId: req.documentId,
      mode: req.mode,
      status: req.status,
      merkleRoot: req.merkleRoot,
      signerEmail: slot.signer.email,
      slotStatus: slot.status,
      signature: slot.signature,
      signedAt: slot.signedAt ? slot.signedAt.toISOString() : null,
      publicKey: slot.userKey?.publicKey ?? null,
    }))
  );

  return {
    exportedAt: new Date().toISOString(),
    organization: org,
    documents: documents.map((d) => ({
      ...d,
      expiresAt: d.expiresAt ? d.expiresAt.toISOString() : null,
      revokedAt: d.revokedAt ? d.revokedAt.toISOString() : null,
      createdAt: d.createdAt.toISOString(),
    })),
    auditEntries: auditRows.map((a) => ({
      id: a.id,
      documentId: a.documentId,
      seq: a.seq,
      actionType: a.actionType,
      actorEmail: a.actor?.email ?? null,
      timestamp: a.timestamp.toISOString(),
      payloadData: a.payloadData,
      previousHash: a.previousHash,
      currentHash: a.currentHash,
    })),
    signatures,
    securityEvents: securityRows.map((e) => ({
      id: e.id,
      action: e.action,
      actorEmail: e.actor?.email ?? null,
      targetEmail: e.target?.email ?? null,
      details: e.details,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function buildSignedComplianceBundle(
  organizationId: string,
  privateKeyBase64?: string
): Promise<SignedComplianceBundle> {
  const keyStr = privateKeyBase64?.trim() || process.env.TRANSPARENCY_PRIVATE_KEY?.trim();
  if (!keyStr) {
    throw new ApiError(503, "SIGNING_KEY_MISSING", "TRANSPARENCY_PRIVATE_KEY is not configured");
  }
  const { privateKey, publicKeyBase64 } = parseServerEd25519PrivateKey(keyStr);
  const payload = await collectCompliancePayload(organizationId);
  const manifestHash = sha256(canonicalJson(payload));
  const signature = sign(null, Buffer.from(manifestHash, "utf8"), privateKey).toString("base64");

  return {
    version: 1,
    algorithm: "Ed25519",
    manifestHash,
    signature,
    publicKey: publicKeyBase64,
    payload,
  };
}

export function verifyComplianceBundle(bundle: SignedComplianceBundle): {
  valid: boolean;
  manifestMatch: boolean;
  signatureValid: boolean;
  computedManifestHash: string;
} {
  const computedManifestHash = sha256(canonicalJson(bundle.payload));
  const manifestMatch = computedManifestHash === bundle.manifestHash;
  const signatureValid = verifyEd25519Signature(
    bundle.publicKey,
    Buffer.from(bundle.manifestHash, "utf8"),
    bundle.signature
  );
  return {
    valid: manifestMatch && signatureValid,
    manifestMatch,
    signatureValid,
    computedManifestHash,
  };
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildComplianceCsv(payload: CompliancePayload): string {
  const rows: string[] = [
    ["recordType", "timestamp", "documentId", "actorEmail", "action", "hash", "details"].join(","),
  ];

  for (const d of payload.documents) {
    rows.push(
      [
        "DOCUMENT",
        d.createdAt,
        d.id,
        "",
        d.status,
        d.merkleRoot,
        `${d.title} (${d.mimeType}, ${d.fileSize} bytes)`,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  for (const a of payload.auditEntries) {
    rows.push(
      ["AUDIT_ENTRY", a.timestamp, a.documentId, a.actorEmail ?? "", a.actionType, a.currentHash, a.payloadData]
        .map(csvCell)
        .join(",")
    );
  }
  for (const s of payload.signatures) {
    rows.push(
      [
        "SIGNATURE",
        s.signedAt ?? "",
        s.documentId,
        s.signerEmail,
        `${s.mode}:${s.slotStatus}`,
        s.merkleRoot,
        s.signature ?? "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  for (const e of payload.securityEvents) {
    rows.push(
      ["SECURITY_EVENT", e.createdAt, "", e.actorEmail ?? "", e.action, "", e.details]
        .map(csvCell)
        .join(",")
    );
  }
  return rows.join("\r\n");
}
