import { NextResponse } from "next/server";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

type Handler = (req: Request, ctx: any) => Promise<Response>;

/** Wraps a route handler: ApiError -> JSON error, anything else -> 500. */
export function handle(fn: Handler): Handler {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof ApiError) {
        return NextResponse.json(
          { success: false, error: { code: e.code, message: e.message } },
          { status: e.status }
        );
      }
      console.error(e);
      return NextResponse.json(
        { success: false, error: { code: "INTERNAL", message: "Internal server error" } },
        { status: 500 }
      );
    }
  };
}

const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_JSON_BYTES = 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export function getMaxUploadBytes(): number {
  const bytes = Number(process.env.MAX_UPLOAD_BYTES);
  if (Number.isInteger(bytes) && bytes > 0) return bytes;
  const mb = Number(process.env.MAX_UPLOAD_MB);
  if (Number.isFinite(mb) && mb > 0) return Math.floor(mb * 1024 * 1024);
  return DEFAULT_MAX_UPLOAD_BYTES;
}

export function getMaxJsonBytes(): number {
  const bytes = Number(process.env.MAX_JSON_BYTES);
  if (Number.isInteger(bytes) && bytes > 0) return bytes;
  return DEFAULT_MAX_JSON_BYTES;
}

export const MAX_UPLOAD_BYTES = getMaxUploadBytes();

/** Reads a request body up to maxBytes, aborting early if Content-Length or streamed bytes exceed the cap. */
async function readBoundedBody(
  req: Request,
  maxBytes: number,
  errorCode: string,
  errorMessage: string
): Promise<Uint8Array> {
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ApiError(413, errorCode, errorMessage);
    }
  }

  if (!req.body) return new Uint8Array(0);

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ApiError(413, errorCode, errorMessage);
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function readJson(req: Request, maxBytes = getMaxJsonBytes()): Promise<Record<string, unknown>> {
  const raw = await readBoundedBody(req, maxBytes, "PAYLOAD_TOO_LARGE", "Request body is too large");
  try {
    const body = JSON.parse(new TextDecoder().decode(raw));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new ApiError(400, "BAD_REQUEST", "Invalid JSON body");
}

/**
 * Extracts client IP. Proxy headers (x-forwarded-for, x-real-ip) are ignored unless
 * TRUST_PROXY=true, preventing clients from spoofing rate-limit keys.
 */
export function clientIp(req: Request): string {
  const trustProxy = process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1";
  if (trustProxy) {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
      const ips = xff
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (ips.length > 0) {
        const hops = Math.max(1, Number.parseInt(process.env.TRUST_PROXY_HOPS ?? "1", 10) || 1);
        return ips[Math.max(0, ips.length - hops)];
      }
    }
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return (req as { ip?: string }).ip || "unknown";
}

/** Reads the multipart field "file" with early body-size checks. */
export async function readFileUpload(req: Request) {
  const maxBytes = getMaxUploadBytes();
  const limitMb = (maxBytes / (1024 * 1024)).toFixed(maxBytes % (1024 * 1024) === 0 ? 0 : 1);
  const tooLargeMsg = `Max file size is ${limitMb} MB`;

  const raw = await readBoundedBody(req, maxBytes + MULTIPART_OVERHEAD_BYTES, "FILE_TOO_LARGE", tooLargeMsg);
  const contentType = req.headers.get("content-type") ?? "";
  const form = await new Response(Buffer.from(raw), {
    headers: contentType ? { "content-type": contentType } : {},
  })
    .formData()
    .catch(() => null);

  const file = form?.get("file");
  if (!form || !file || typeof file === "string") {
    throw new ApiError(400, "BAD_REQUEST", "A file is required (multipart field 'file')");
  }
  if (file.size === 0) throw new ApiError(400, "BAD_REQUEST", "File is empty");
  if (file.size > maxBytes) throw new ApiError(413, "FILE_TOO_LARGE", tooLargeMsg);
  return { form, name: file.name, type: file.type, buf: Buffer.from(await file.arrayBuffer()) };
}
