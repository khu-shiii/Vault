import { ApiError, handle, ok } from "@/lib/api";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Daily verification counts for 30 days, scored by the FastAPI service with explanations. */
export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:read");
  const since = new Date(Date.now() - 30 * 86_400_000);

  const attempts = await db.verificationAttempt.findMany({
    where: { verifiedAt: { gte: since }, document: { organizationId: user.organizationId } },
    select: { verifiedAt: true },
    take: 20000,
  });

  const byDay = new Map<string, number>();
  for (const a of attempts) {
    const d = a.verifiedAt.toISOString().slice(0, 10);
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }
  const days = [...byDay.keys()].sort();
  const values = days.map((d) => byDay.get(d) ?? 0);

  if (values.length < 2) return ok({ model: "none", mean: 0, stdev: 0, days: [] });

  const base = process.env.ANOMALY_URL;
  if (!base) throw new ApiError(503, "ANOMALY_UNAVAILABLE", "ANOMALY_URL is not set");

  let res: Response;
  try {
    res = await fetch(`${base}/score`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values, threshold: 3 }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    throw new ApiError(503, "ANOMALY_UNAVAILABLE", "Anomaly service did not respond");
  }
  if (!res.ok) throw new ApiError(503, "ANOMALY_UNAVAILABLE", "Anomaly service returned an error");

  const scored = (await res.json()) as {
    model: string;
    mean?: number;
    stdev?: number;
    scores: number[];
    anomalies: number[];
    reasons?: string[];
  };

  const mean = scored.mean ?? 0;
  const stdev = scored.stdev ?? 0;

  return ok({
    model: scored.model,
    mean,
    stdev,
    days: days.map((day, i) => {
      const flagged = scored.anomalies.includes(i);
      const z = scored.scores[i];
      const count = values[i];
      const direction = count >= mean ? "above" : "below";
      const reason =
        scored.reasons?.[i] ??
        (flagged
          ? `${count} verifications vs mean ${mean} (stdev ${stdev}, z=${z}, ${z}σ ${direction} mean)`
          : "Within normal range");
      return { day, count, z, flagged, reason };
    }),
  });
});
