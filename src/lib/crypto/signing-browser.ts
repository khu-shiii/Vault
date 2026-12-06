const PKCS8_ED25519_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

export interface StoredSigningKey {
  algorithm: "Ed25519";
  publicKey: string;
  privateKeyPkcs8: string;
  createdAt: string;
}

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < view.length; i++) bin += String.fromCharCode(view[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function ensureEd25519Support() {
  if (!globalThis.crypto?.subtle) {
    throw new Error("WebCrypto is unavailable (requires HTTPS or localhost)");
  }
}

export function buildSigningPayloadBytes(merkleRoot: string, requestId: string, timestamp: string): Uint8Array {
  return new TextEncoder().encode(`${merkleRoot}:${requestId}:${timestamp}`);
}

/** Generates an Ed25519 keypair in the browser; the private key never leaves the device. */
export async function generateEd25519Keypair(): Promise<StoredSigningKey> {
  ensureEd25519Support();
  const kp = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const [rawPub, pkcs8Priv] = await Promise.all([
    crypto.subtle.exportKey("raw", kp.publicKey),
    crypto.subtle.exportKey("pkcs8", kp.privateKey),
  ]);
  return {
    algorithm: "Ed25519",
    publicKey: toBase64(rawPub),
    privateKeyPkcs8: toBase64(pkcs8Priv),
    createdAt: new Date().toISOString(),
  };
}

/** Signs merkleRoot:requestId:timestamp in the browser with an Ed25519 private key. */
export async function signWithPrivateKey(
  privateKeyBase64: string,
  merkleRoot: string,
  requestId: string,
  timestamp: string
): Promise<string> {
  ensureEd25519Support();
  const rawOrPkcs8 = fromBase64(privateKeyBase64);
  let pkcs8Bytes: Uint8Array;
  if (rawOrPkcs8.length === 32) {
    pkcs8Bytes = new Uint8Array(PKCS8_ED25519_PREFIX.length + 32);
    pkcs8Bytes.set(PKCS8_ED25519_PREFIX, 0);
    pkcs8Bytes.set(rawOrPkcs8, PKCS8_ED25519_PREFIX.length);
  } else if (rawOrPkcs8.length === 48) {
    pkcs8Bytes = rawOrPkcs8;
  } else {
    throw new Error("Invalid Ed25519 private key length");
  }

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8Bytes.buffer.slice(pkcs8Bytes.byteOffset, pkcs8Bytes.byteOffset + pkcs8Bytes.byteLength) as ArrayBuffer,
    "Ed25519",
    false,
    ["sign"]
  );
  const payload = buildSigningPayloadBytes(merkleRoot, requestId, timestamp);
  const sig = await crypto.subtle.sign(
    "Ed25519",
    key,
    payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer
  );
  return toBase64(sig);
}

const storageKeyFor = (userId: string) => `vault:ed25519:${userId}`;

export function loadStoredSigningKey(userId: string): StoredSigningKey | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKeyFor(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSigningKey>;
    if (parsed.algorithm !== "Ed25519" || !parsed.publicKey || !parsed.privateKeyPkcs8) return null;
    return parsed as StoredSigningKey;
  } catch {
    return null;
  }
}

export function saveStoredSigningKey(userId: string, key: StoredSigningKey): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKeyFor(userId), JSON.stringify(key));
}

export function clearStoredSigningKey(userId: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(storageKeyFor(userId));
}
