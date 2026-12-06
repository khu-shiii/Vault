import { ApiError, clientIp, handle, ok, readJson } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { parseHashes, verifyHashes } from "@/lib/verify";

const DEFAULT_MAX_BATCH = 20;

export function getMaxVerifyBatch(): number {
  const n = Number(process.env.MAX_VERIFY_BATCH);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_BATCH;
}

/** Zero-upload verification: the browser sends only hashes (single item or bounded batch). */
export const POST = handle(async (req) => {
  const ip = clientIp(req);
  await rateLimit(`verify:${ip}`, 30, 60_000);

  const body = await readJson(req);

  if (Array.isArray(body.items)) {
    const maxBatch = getMaxVerifyBatch();
    if (body.items.length === 0 || body.items.length > maxBatch) {
      throw new ApiError(400, "BAD_REQUEST", `Batch size must be between 1 and ${maxBatch} files`);
    }

    const results = [];
    for (const raw of body.items) {
      const item = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const name = typeof item.name === "string" ? item.name.slice(0, 255) : "unnamed";
      try {
        const parsed = parseHashes(item);
        const verdict = await verifyHashes({ ...parsed, ip });
        results.push({ name, ...verdict });
      } catch (err) {
        const message = err instanceof ApiError ? err.message : "Invalid hashes";
        results.push({
          name,
          authentic: false,
          state: "error" as const,
          reason: message,
        });
      }
    }
    return ok({ results });
  }

  return ok(await verifyHashes({ ...parseHashes(body), ip }));
});
