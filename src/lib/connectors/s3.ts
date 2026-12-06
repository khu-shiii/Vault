import { createHash, createHmac } from "crypto";
import type { StorageConnector, StorageObjectMeta } from "./types";

export interface S3Config {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint?: string;
}

const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();

function signV4Headers(
  cfg: S3Config,
  method: string,
  path: string,
  query: string,
  now = new Date()
): { url: string; headers: Record<string, string> } {
  const base = (cfg.endpoint || `https://s3.${cfg.region}.amazonaws.com`).replace(/\/$/, "");
  const parsed = new URL(base);
  const host = parsed.host;
  const fullPath = cfg.endpoint ? `/${cfg.bucket}${path}` : `/${cfg.bucket}${path}`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex("");

  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [method, fullPath, query, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  return {
    url: `${base}${fullPath}${query ? `?${query}` : ""}`,
    headers: {
      host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export class S3StorageConnector implements StorageConnector {
  readonly name = "s3";

  constructor(private cfg: S3Config) {}

  static fromEnv(): S3StorageConnector | null {
    const bucket = process.env.S3_BUCKET?.trim();
    const region = process.env.S3_REGION?.trim() || "us-east-1";
    const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
    const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
    if (!bucket || !accessKeyId || !secretAccessKey) return null;
    return new S3StorageConnector({ bucket, region, accessKeyId, secretAccessKey, endpoint });
  }

  async listObjects(prefix = ""): Promise<StorageObjectMeta[]> {
    const query = `list-type=2${prefix ? `&prefix=${encodeURIComponent(prefix)}` : ""}`;
    const { url, headers } = signV4Headers(this.cfg, "GET", "/", query);
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`S3 ListObjectsV2 failed (${res.status})`);
    const xml = await res.text();

    const items: StorageObjectMeta[] = [];
    const contentsRe = /<Contents>([\s\S]*?)<\/Contents>/g;
    let m: RegExpExecArray | null;
    while ((m = contentsRe.exec(xml)) !== null) {
      const block = m[1];
      const keyMatch = /<Key>([^<]+)<\/Key>/.exec(block);
      const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
      if (keyMatch && !keyMatch[1].endsWith("/")) {
        items.push({ key: keyMatch[1], size: Number(sizeMatch?.[1] ?? 0) });
      }
    }
    return items;
  }

  async openStream(key: string): Promise<ReadableStream<Uint8Array>> {
    const encodedKey = key.split("/").map(encodeURIComponent).join("/");
    const { url, headers } = signV4Headers(this.cfg, "GET", `/${encodedKey}`, "");
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok || !res.body) throw new Error(`S3 GetObject failed (${res.status}) for ${key}`);
    return res.body;
  }
}
