import net from "net";
import tls from "tls";
import { ApiError } from "./api";

const INCR_TTL_SCRIPT =
  'local c = redis.call("INCR", KEYS[1]); if c == 1 then redis.call("PEXPIRE", KEYS[1], ARGV[1]); end; return c';

// In-memory fallback stores (used when REDIS_URL is empty).
const memoryHits = new Map<string, number[]>();
const memoryCounters = new Map<string, { count: number; expiresAt: number }>();
const memoryLocks = new Map<string, number>();

export function resetRateLimitMemory(): void {
  memoryHits.clear();
  memoryCounters.clear();
  memoryLocks.clear();
}

export function getRateLimitBackend(): "upstash-rest" | "redis" | "memory" {
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    if (process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim()) {
      return "upstash-rest";
    }
    return "memory";
  }
  if (url.startsWith("https://") || url.startsWith("http://")) return "upstash-rest";
  return "redis";
}

function upstashConfig(): { url: string; token: string } {
  const raw = process.env.REDIS_URL?.trim();
  if (raw && (raw.startsWith("https://") || raw.startsWith("http://"))) {
    const parsed = new URL(raw);
    const token =
      decodeURIComponent(parsed.password || parsed.username || "") ||
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
      "";
    parsed.username = "";
    parsed.password = "";
    return { url: parsed.toString().replace(/\/$/, ""), token };
  }
  return {
    url: (process.env.UPSTASH_REDIS_REST_URL ?? "").trim().replace(/\/$/, ""),
    token: (process.env.UPSTASH_REDIS_REST_TOKEN ?? "").trim(),
  };
}

async function upstashCommand(args: (string | number)[]): Promise<unknown> {
  const { url, token } = upstashConfig();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args.map((a) => String(a))),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`Upstash REST error (${res.status})`);
  const json = (await res.json()) as { result?: unknown; error?: string };
  if (json.error) throw new Error(json.error);
  return json.result;
}

function encodeRespCommand(args: (string | number)[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`)];
  for (const arg of args) {
    const buf = Buffer.from(String(arg), "utf8");
    parts.push(Buffer.from(`$${buf.length}\r\n`), buf, Buffer.from("\r\n"));
  }
  return Buffer.concat(parts);
}

function parseRespReply(buf: Buffer, offset = 0): { value: unknown; next: number } | null {
  if (offset >= buf.length) return null;
  const lineEnd = buf.indexOf("\r\n", offset);
  if (lineEnd === -1) return null;

  const prefix = String.fromCharCode(buf[offset]);
  const line = buf.subarray(offset + 1, lineEnd).toString("utf8");

  if (prefix === "+" || prefix === ":") {
    return { value: prefix === ":" ? Number(line) : line, next: lineEnd + 2 };
  }
  if (prefix === "-") {
    throw new Error(line);
  }
  if (prefix === "$") {
    const len = Number(line);
    if (len === -1) return { value: null, next: lineEnd + 2 };
    const start = lineEnd + 2;
    const end = start + len;
    if (buf.length < end + 2) return null;
    return { value: buf.subarray(start, end).toString("utf8"), next: end + 2 };
  }
  if (prefix === "*") {
    const count = Number(line);
    if (count === -1) return { value: null, next: lineEnd + 2 };
    const items: unknown[] = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i++) {
      const parsed = parseRespReply(buf, cursor);
      if (!parsed) return null;
      items.push(parsed.value);
      cursor = parsed.next;
    }
    return { value: items, next: cursor };
  }
  throw new Error(`Unexpected RESP prefix: ${prefix}`);
}

async function redisTcpPipeline(redisUrl: string, commands: (string | number)[][]): Promise<unknown[]> {
  const parsed = new URL(redisUrl);
  const useTls = parsed.protocol === "rediss:";
  const port = Number(parsed.port) || 6379;
  const host = parsed.hostname || "localhost";
  const username = parsed.username ? decodeURIComponent(parsed.username) : "";
  const password = parsed.password ? decodeURIComponent(parsed.password) : "";
  const dbIndex = parsed.pathname && parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0;

  const preamble: (string | number)[][] = [];
  if (password) preamble.push(username ? ["AUTH", username, password] : ["AUTH", password]);
  if (Number.isInteger(dbIndex) && dbIndex > 0) preamble.push(["SELECT", dbIndex]);

  const all = [...preamble, ...commands];
  const payload = Buffer.concat(all.map(encodeRespCommand));

  return new Promise((resolve, reject) => {
    const socket = useTls
      ? tls.connect({ host, port, servername: host })
      : net.createConnection({ host, port });

    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("Redis command timed out"));
    }, 3000);

    let buffer = Buffer.alloc(0);
    const results: unknown[] = [];

    const finish = (err?: Error) => {
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(results.slice(preamble.length));
    };

    socket.on("error", (err) => finish(err));
    socket.on("connect", () => {
      socket.write(payload);
    });
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        while (results.length < all.length) {
          const reply = parseRespReply(buffer);
          if (!reply) break;
          results.push(reply.value);
          buffer = buffer.subarray(reply.next);
        }
        if (results.length === all.length) finish();
      } catch (err) {
        finish(err as Error);
      }
    });
  });
}

async function redisEvalIncr(key: string, windowMs: number): Promise<number> {
  const backend = getRateLimitBackend();
  if (backend === "upstash-rest") {
    const result = await upstashCommand(["EVAL", INCR_TTL_SCRIPT, 1, key, windowMs]);
    return Number(result);
  }
  const [result] = await redisTcpPipeline(process.env.REDIS_URL!.trim(), [
    ["EVAL", INCR_TTL_SCRIPT, 1, key, windowMs],
  ]);
  return Number(result);
}

async function redisGet(key: string): Promise<string | null> {
  const backend = getRateLimitBackend();
  if (backend === "upstash-rest") {
    const result = await upstashCommand(["GET", key]);
    return result === null || result === undefined ? null : String(result);
  }
  const [result] = await redisTcpPipeline(process.env.REDIS_URL!.trim(), [["GET", key]]);
  return result === null || result === undefined ? null : String(result);
}

async function redisSetPx(key: string, value: string, ttlMs: number): Promise<void> {
  const backend = getRateLimitBackend();
  if (backend === "upstash-rest") {
    await upstashCommand(["SET", key, value, "PX", ttlMs]);
    return;
  }
  await redisTcpPipeline(process.env.REDIS_URL!.trim(), [["SET", key, value, "PX", ttlMs]]);
}

async function redisDel(...keys: string[]): Promise<void> {
  const backend = getRateLimitBackend();
  if (backend === "upstash-rest") {
    await upstashCommand(["DEL", ...keys]);
    return;
  }
  await redisTcpPipeline(process.env.REDIS_URL!.trim(), [["DEL", ...keys]]);
}

function memoryRateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const recent = (memoryHits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    memoryHits.set(key, recent);
    throw new ApiError(429, "RATE_LIMITED", "Too many requests, try again later");
  }
  recent.push(now);
  memoryHits.set(key, recent);

  if (memoryHits.size > 10_000) {
    for (const [k, v] of memoryHits) {
      if (v.length === 0 || now - v[v.length - 1] >= windowMs) memoryHits.delete(k);
    }
  }
}

/**
 * Rate limiter backed by Redis (RESP `redis://`/`rediss://` or Upstash REST `https://`)
 * when REDIS_URL is configured, falling back to an in-memory sliding window when empty.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<void> {
  if (getRateLimitBackend() === "memory") {
    memoryRateLimit(key, limit, windowMs);
    return;
  }
  const count = await redisEvalIncr(`rl:${key}`, windowMs);
  if (count > limit) {
    throw new ApiError(429, "RATE_LIMITED", "Too many requests, try again later");
  }
}

const lockoutThreshold = () => Math.max(1, Number(process.env.LOGIN_LOCKOUT_THRESHOLD) || 5);
const lockoutDurationMs = () => Math.max(1000, Number(process.env.LOGIN_LOCKOUT_MS) || 15 * 60_000);

export async function checkLoginLockout(email: string): Promise<void> {
  const lockKey = `lockout:locked:${email}`;
  if (getRateLimitBackend() === "memory") {
    const until = memoryLocks.get(lockKey);
    if (until && until > Date.now()) {
      throw new ApiError(429, "ACCOUNT_LOCKED", "Account temporarily locked due to repeated failed logins. Try again later.");
    }
    if (until) memoryLocks.delete(lockKey);
    return;
  }

  const val = await redisGet(lockKey);
  if (val) {
    throw new ApiError(429, "ACCOUNT_LOCKED", "Account temporarily locked due to repeated failed logins. Try again later.");
  }
}

export async function recordLoginFailure(email: string): Promise<void> {
  const threshold = lockoutThreshold();
  const ttlMs = lockoutDurationMs();
  const failKey = `lockout:fails:${email}`;
  const lockKey = `lockout:locked:${email}`;

  if (getRateLimitBackend() === "memory") {
    const now = Date.now();
    const cur = memoryCounters.get(failKey);
    const nextCount = cur && cur.expiresAt > now ? cur.count + 1 : 1;
    memoryCounters.set(failKey, { count: nextCount, expiresAt: now + ttlMs });
    if (nextCount >= threshold) {
      memoryLocks.set(lockKey, now + ttlMs);
    }
    return;
  }

  const count = await redisEvalIncr(failKey, ttlMs);
  if (count >= threshold) {
    await redisSetPx(lockKey, "1", ttlMs);
  }
}

export async function clearLoginFailures(email: string): Promise<void> {
  const failKey = `lockout:fails:${email}`;
  const lockKey = `lockout:locked:${email}`;
  if (getRateLimitBackend() === "memory") {
    memoryCounters.delete(failKey);
    memoryLocks.delete(lockKey);
    return;
  }
  await redisDel(failKey, lockKey);
}
