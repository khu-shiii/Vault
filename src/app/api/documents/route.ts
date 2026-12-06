import { ApiError, handle, ok, readFileUpload } from "@/lib/api";
import { db } from "@/lib/db";
import { appendAudit } from "@/lib/audit/append";
import { requirePermission } from "@/lib/auth/session";
import { buildMerkleTree, chunkBuffer, sha256 } from "@/lib/crypto/merkle";
import { computeDocumentStatus } from "@/lib/lifecycle";
import { notifyOrganization } from "@/lib/notifications";
import { checkAndRecordUploadUsage } from "@/lib/usage";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:read");
  const documents = await db.document.findMany({
    where: { organizationId: user.organizationId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      title: true,
      fileSize: true,
      mimeType: true,
      fileHash: true,
      merkleRoot: true,
      status: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
    },
  });
  return ok({ documents });
});

// Only hashes are stored. The uploaded bytes are discarded after hashing.
export const POST = handle(async (req) => {
  const user = await requirePermission(req, "document:upload");
  const { form, name, type, buf } = await readFileUpload(req);

  const orgPolicy = await db.organization.findUnique({
    where: { id: user.organizationId },
    select: {
      retentionDays: true,
      expiringWindowDays: true,
      allowedMimeTypes: true,
      maxFileSizeBytes: true,
      defaultPublicBadge: true,
    },
  });

  const mimeType = (type || "application/octet-stream").toLowerCase();
  const allowedMimes = Array.isArray(orgPolicy?.allowedMimeTypes)
    ? orgPolicy.allowedMimeTypes.filter((m): m is string => typeof m === "string").map((m) => m.toLowerCase())
    : [];
  if (allowedMimes.length > 0 && !allowedMimes.includes(mimeType)) {
    throw new ApiError(400, "UNSUPPORTED_FILE_TYPE", `File type "${mimeType}" is not allowed by your organization policy`);
  }
  if (orgPolicy?.maxFileSizeBytes && buf.length > orgPolicy.maxFileSizeBytes) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", `File exceeds organization limit of ${orgPolicy.maxFileSizeBytes} bytes`);
  }

  const rawExpires = form.get("expiresAt");
  let expiresAt: Date | null = null;
  if (typeof rawExpires === "string" && rawExpires.trim()) {
    const parsed = new Date(rawExpires.trim());
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      throw new ApiError(400, "BAD_REQUEST", "expiresAt must be a valid future date");
    }
    expiresAt = parsed;
  } else if (orgPolicy?.retentionDays && orgPolicy.retentionDays > 0) {
    expiresAt = new Date(Date.now() + orgPolicy.retentionDays * 86_400_000);
  }

  const status = computeDocumentStatus({ expiresAt, revokedAt: null }, orgPolicy?.expiringWindowDays ?? 7);

  const rawPublic = form.get("isPublic");
  const isPublic =
    rawPublic === "true" ? true : rawPublic === "false" ? false : (orgPolicy?.defaultPublicBadge ?? false);

  const title = (String(form.get("title") ?? "").trim() || name || "untitled").slice(0, 255);
  const fileHash = sha256(buf);
  const tree = buildMerkleTree(chunkBuffer(buf));

  await checkAndRecordUploadUsage(user.organizationId, buf.length, tree.blocks.length);

  const document = await db.document.create({
    data: {
      organizationId: user.organizationId,
      title,
      fileHash,
      merkleRoot: tree.root,
      fileSize: buf.length,
      mimeType,
      isPublic,
      expiresAt,
      status,
      merkleBlocks: { create: tree.blocks },
    },
  });

  try {
    await appendAudit(document.id, user.userId, "UPLOAD", { title, fileHash, merkleRoot: tree.root });
  } catch (e) {
    await db.document.delete({ where: { id: document.id } }).catch(() => {}); // no audit entry yet, so delete is allowed
    throw e;
  }

  await notifyOrganization(user.organizationId, "upload", {
    subject: `[Vault] Document attested: ${title}`,
    text: `"${title}" was attested (root ${tree.root.slice(0, 16)}…).`,
  });

  return ok(
    {
      document: {
        id: document.id, title, fileHash, merkleRoot: tree.root,
        fileSize: buf.length, blocks: tree.blocks.length, status: document.status,
        expiresAt: document.expiresAt, createdAt: document.createdAt,
      },
    },
    201
  );
});