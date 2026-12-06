import { isIP } from "net";

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

function expandIpv6(ip: string): bigint | null {
  const zoneIdx = ip.indexOf("%");
  const clean = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  const parts = clean.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":").filter(Boolean) : [];
  const right = parts[1] ? parts[1].split(":").filter(Boolean) : [];
  if (parts.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  let out = 0n;
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    out = (out << 16n) | BigInt(parseInt(g, 16));
  }
  return out;
}

function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.startsWith("::ffff:")) {
    const v4 = trimmed.slice(7);
    if (isIP(v4) === 4) return v4;
  }
  return trimmed;
}

export function isValidIpOrCidr(entry: string): boolean {
  const trimmed = entry.trim();
  if (!trimmed) return false;
  const slash = trimmed.indexOf("/");
  if (slash === -1) return isIP(trimmed) !== 0;

  const addr = trimmed.slice(0, slash);
  const prefixRaw = trimmed.slice(slash + 1);
  if (!/^\d+$/.test(prefixRaw)) return false;
  const prefix = Number(prefixRaw);
  const kind = isIP(addr);
  if (kind === 4) return prefix >= 0 && prefix <= 32;
  if (kind === 6) return prefix >= 0 && prefix <= 128;
  return false;
}

export function isIpAllowed(clientIpAddr: string, allowlist: unknown): boolean {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return true;
  const entries = allowlist.filter((e): e is string => typeof e === "string" && e.trim().length > 0);
  if (entries.length === 0) return true;

  const ip = normalizeIp(clientIpAddr);
  const ipKind = isIP(ip);
  if (ipKind === 0) return false;

  for (const rawEntry of entries) {
    const entry = normalizeIp(rawEntry);
    const slash = entry.indexOf("/");
    if (slash === -1) {
      if (ip === entry) return true;
      continue;
    }

    const net = normalizeIp(entry.slice(0, slash));
    const prefix = Number(entry.slice(slash + 1));
    if (!Number.isInteger(prefix)) continue;

    if (ipKind === 4 && isIP(net) === 4 && prefix >= 0 && prefix <= 32) {
      const a = ipv4ToInt(ip);
      const b = ipv4ToInt(net);
      if (a === null || b === null) continue;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      if ((a & mask) === (b & mask)) return true;
    } else if (ipKind === 6 && isIP(net) === 6 && prefix >= 0 && prefix <= 128) {
      const a = expandIpv6(ip);
      const b = expandIpv6(net);
      if (a === null || b === null) continue;
      const shift = BigInt(128 - prefix);
      if ((a >> shift) === (b >> shift)) return true;
    }
  }

  return false;
}
