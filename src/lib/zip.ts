export interface ZipEntry {
  name: string;
  data: ArrayBuffer;
}

const MAX_ZIP_ENTRIES = 100;
const MAX_UNCOMPRESSED_TOTAL = 250 * 1024 * 1024;

async function inflateRaw(compressed: Uint8Array): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream is not supported in this browser");
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  return new Response(stream).arrayBuffer();
}

/** Extracts files from a standard PKZIP archive in-memory (supports STORED=0 and DEFLATE=8). */
export async function extractZipEntries(buffer: ArrayBuffer): Promise<ZipEntry[]> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // Locate End of Central Directory (EOCD: 0x06054b50) scanning backwards.
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid ZIP archive");

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries > MAX_ZIP_ENTRIES * 2) {
    throw new Error(`ZIP contains too many entries (max ${MAX_ZIP_ENTRIES} files)`);
  }

  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("Corrupt ZIP central directory");
    }

    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || name.startsWith("__MACOSX/")) continue;
    if (entries.length >= MAX_ZIP_ENTRIES) {
      throw new Error(`ZIP exceeds maximum of ${MAX_ZIP_ENTRIES} files`);
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_TOTAL) {
      throw new Error("ZIP uncompressed size exceeds 250 MB limit");
    }

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupt local header for ${name}`);
    }
    const lNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const slice = bytes.subarray(dataStart, dataStart + compressedSize);

    let data: ArrayBuffer;
    if (method === 0) {
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);
      data = copy.buffer;
    } else if (method === 8) {
      data = await inflateRaw(slice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for ${name}`);
    }

    entries.push({ name, data });
  }

  return entries;
}
