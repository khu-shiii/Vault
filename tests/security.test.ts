import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError, clientIp, readFileUpload, readJson } from "../src/lib/api";
import {
  checkLoginLockout,
  clearLoginFailures,
  getRateLimitBackend,
  rateLimit,
  recordLoginFailure,
  resetRateLimitMemory,
} from "../src/lib/rate-limit";
import { middleware } from "../src/middleware";

const origEnv = { ...process.env };

beforeEach(() => {
  resetRateLimitMemory();
});

afterEach(() => {
  process.env = { ...origEnv };
  vi.unstubAllGlobals();
  resetRateLimitMemory();
});

describe("clientIp()", () => {
  it("ignores x-forwarded-for when TRUST_PROXY is not enabled", () => {
    delete process.env.TRUST_PROXY;
    const req = new Request("http://localhost/x", {
      headers: { "x-forwarded-for": "203.0.113.99", "x-real-ip": "203.0.113.88" },
    });
    expect(clientIp(req)).toBe("unknown");
  });

  it("extracts rightmost hop when TRUST_PROXY=true to resist client spoofing", () => {
    process.env.TRUST_PROXY = "true";
    process.env.TRUST_PROXY_HOPS = "1";
    const req = new Request("http://localhost/x", {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.42" },
    });
    expect(clientIp(req)).toBe("198.51.100.42");
  });
});

describe("rateLimit() and lockout", () => {
  it("falls back to in-memory sliding window when REDIS_URL is empty", async () => {
    delete process.env.REDIS_URL;
    expect(getRateLimitBackend()).toBe("memory");

    await rateLimit("test-mem", 2, 60_000);
    await rateLimit("test-mem", 2, 60_000);
    await expect(rateLimit("test-mem", 2, 60_000)).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
    });
  });

  it("uses Upstash REST backend when REDIS_URL is https://", async () => {
    process.env.REDIS_URL = "https://default:secret-token@example.upstash.io";
    expect(getRateLimitBackend()).toBe("upstash-rest");

    let count = 0;
    const fetchMock = vi.fn(async () => {
      count += 1;
      return new Response(JSON.stringify({ result: count }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await rateLimit("test-upstash", 2, 60_000);
    await rateLimit("test-upstash", 2, 60_000);
    await expect(rateLimit("test-upstash", 2, 60_000)).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("locks account temporarily after repeated failures and clears on success", async () => {
    delete process.env.REDIS_URL;
    process.env.LOGIN_LOCKOUT_THRESHOLD = "3";

    await checkLoginLockout("a@b.com");
    await recordLoginFailure("a@b.com");
    await recordLoginFailure("a@b.com");
    await checkLoginLockout("a@b.com");
    await recordLoginFailure("a@b.com");

    await expect(checkLoginLockout("a@b.com")).rejects.toMatchObject({
      status: 429,
      code: "ACCOUNT_LOCKED",
    });

    await clearLoginFailures("a@b.com");
    await checkLoginLockout("a@b.com");
  });
});

describe("early body size rejection", () => {
  it("rejects oversize upload via Content-Length without reading stream", async () => {
    process.env.MAX_UPLOAD_BYTES = "1024";
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const getReaderSpy = vi.spyOn(stream, "getReader");
    const req = new Request("http://localhost/api/documents", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=abc",
        "content-length": String(200 * 1024),
      },
      body: stream,
      // @ts-expect-error duplex required by Node Request with ReadableStream
      duplex: "half",
    });

    await expect(readFileUpload(req)).rejects.toMatchObject({ status: 413, code: "FILE_TOO_LARGE" });
    expect(getReaderSpy).not.toHaveBeenCalled();
    expect(req.bodyUsed).toBe(false);
  });

  it("rejects oversize chunked stream early without Content-Length", async () => {
    process.env.MAX_UPLOAD_BYTES = "1024";
    let chunksPulled = 0;
    const stream = new ReadableStream({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
        if (chunksPulled >= 10) controller.close();
      },
    });
    const req = new Request("http://localhost/api/documents", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=abc" },
      body: stream,
      // @ts-expect-error duplex required by Node Request with ReadableStream
      duplex: "half",
    });

    await expect(readFileUpload(req)).rejects.toBeInstanceOf(ApiError);
    expect(chunksPulled).toBeLessThan(10);
  });

  it("rejects oversize JSON body early", async () => {
    const req = new Request("http://localhost/api/verify/hashes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: "x".repeat(4096) }),
    });
    await expect(readJson(req, 512)).rejects.toMatchObject({ status: 413, code: "PAYLOAD_TOO_LARGE" });
  });
});

describe("security headers middleware", () => {
  it("attaches CSP, HSTS, X-Content-Type-Options, Referrer-Policy, and frame-ancestors none", () => {
    const res = middleware(new NextRequest("http://localhost/dashboard"));
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });
});
