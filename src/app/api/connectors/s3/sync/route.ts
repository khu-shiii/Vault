import { ApiError, handle, ok, readJson } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import { S3StorageConnector } from "@/lib/connectors/s3";
import { ingestFromConnector } from "@/lib/connectors/types";

export const POST = handle(async (req) => {
  const user = await requirePermission(req, "document:upload");
  const connector = S3StorageConnector.fromEnv();
  if (!connector) {
    throw new ApiError(503, "S3_NOT_CONFIGURED", "S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY must be set");
  }
  const body = await readJson(req).catch(() => ({} as Record<string, unknown>));
  const prefix = typeof body.prefix === "string" ? body.prefix.trim() : undefined;

  const result = await ingestFromConnector(connector, {
    organizationId: user.organizationId,
    actorId: user.userId,
    prefix,
  });

  return ok(result);
});
