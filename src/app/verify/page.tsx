"use client";

import { DragEvent, useState, useRef, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { CopyButton } from "@/components/CopyButton";
import { Badge } from "@/components/Badge";
import { formatFileSize } from "@/lib/format";
import { verifyFilesInBatches, verifyInBrowser, type BulkVerifyItemResult } from "@/lib/verify-client";
import { extractZipEntries } from "@/lib/zip";
import { hashLeafBrowser, verifyMerkleProofBrowser, type MerkleProofStepBrowser } from "@/lib/crypto/merkle-browser";
import {
  ShieldCheckIcon,
  ShieldAlertIcon,
  UploadCloudIcon,
  FileTextIcon,
  LayersIcon,
  AlertCircleIcon,
  Spinner,
  LockIcon,
  CheckIcon,
  XIcon,
  ArrowRightIcon,
} from "@/components/Icons";

interface SignatureSummary {
  requestId: string;
  requestStatus: string;
  signerEmail: string;
  signedAt: string;
  publicKey: string | null;
  valid: boolean;
}

interface Result {
  authentic: boolean;
  document?: { title: string; registeredAt: string; status?: string | null; expiresAt?: string | null };
  signatures?: SignatureSummary[];
  closestMatch: null | {
    title: string;
    storedBlocks: number;
    candidateBlocks: number;
    tamperedBlocks: { index: number; byteStart: number | null; byteEnd: number | null }[];
  };
  computed: { fileHash: string; merkleRoot: string; blocks: number };
  state?: "current" | "superseded" | "unrecognized";
  versionNumber?: number | null;
  currentVersionNumber?: number | null;
}
function VerifyStateBanner({ result }: { result: Result }) {
  if (result.state !== "superseded") return null;
  return (
    <div role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-900">
      <p className="font-semibold">Authentic, but superseded</p>
      <p className="text-sm">
        These bytes were registered as version {result.versionNumber}. The current version is{" "}
        {result.currentVersionNumber}. This is not the latest copy of the document.
      </p>
    </div>
  );
}
function VerifyForm() {
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<"single" | "bulk" | "proof">("single");
  const [file, setFile] = useState<File | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Bulk verification state
  const [bulkResults, setBulkResults] = useState<BulkVerifyItemResult[] | null>(null);
  const [bulkProgress, setBulkProgress] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  // Selective disclosure proof verifier state
  const [proofJsonText, setProofJsonText] = useState("");
  const [blockBytesFile, setBlockBytesFile] = useState<File | null>(null);
  const [proofResults, setProofResults] = useState<
    { blockIndex: number; valid: boolean; blockMatch: boolean | null }[] | null
  >(null);

  useEffect(() => {
    const docIdParam = searchParams.get("documentId");
    if (docIdParam) {
      setDocumentId(docIdParam);
    }
  }, [searchParams]);

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const droppedFile = e.dataTransfer.files[0] ?? null;
    if (droppedFile) {
      setFile(droppedFile);
      setResult(null);
      setError("");
    }
  }

  async function verify() {
    if (!file) return;
    setBusy(true);
    setError("");
    setResult(null);

    try {
      setResult(await verifyInBrowser(file, documentId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const resetAll = () => {
    setFile(null);
    setResult(null);
    setError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  async function onBulkSelect(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setBulkBusy(true);
    setError("");
    setBulkResults(null);
    try {
      const items: { name: string; buffer: ArrayBuffer }[] = [];
      for (const f of Array.from(fileList)) {
        if (f.name.toLowerCase().endsWith(".zip")) {
          const entries = await extractZipEntries(await f.arrayBuffer());
          for (const e of entries) items.push({ name: `${f.name}:${e.name}`, buffer: e.data });
        } else {
          items.push({ name: f.name, buffer: await f.arrayBuffer() });
        }
      }
      if (items.length === 0) throw new Error("No files found to verify.");
      if (items.length > 100) throw new Error("Maximum 100 files per bulk run.");
      const res = await verifyFilesInBatches(items, (done, total) => {
        setBulkProgress(`Hashed ${done} / ${total} files…`);
      });
      setBulkResults(res);
    } catch (e) {
      setError((e as Error).message || "Bulk verification failed.");
    } finally {
      setBulkBusy(false);
      setBulkProgress("");
    }
  }

  function exportBulkCsv() {
    if (!bulkResults) return;
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = [
      ["File", "Authentic", "State", "Document", "Details"].join(","),
      ...bulkResults.map((r) =>
        [
          esc(r.name),
          String(r.authentic),
          esc(r.state),
          esc(r.document?.title ?? ""),
          esc(r.reason ?? (r.state === "superseded" ? `v${r.versionNumber} of v${r.currentVersionNumber}` : "")),
        ].join(",")
      ),
    ].join("\n");
    const blob = new Blob([rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vault-bulk-verification.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onVerifyProofJson() {
    setError("");
    setProofResults(null);
    try {
      const parsed = JSON.parse(proofJsonText) as {
        merkleRoot?: string;
        proofs?: { blockIndex: number; leafHash: string; proof: MerkleProofStepBrowser[] }[];
      };
      if (!parsed.merkleRoot || !Array.isArray(parsed.proofs) || parsed.proofs.length === 0) {
        throw new Error("Proof JSON must include merkleRoot and non-empty proofs array.");
      }
      const rawChunkHash = blockBytesFile
        ? await hashLeafBrowser(new Uint8Array(await blockBytesFile.arrayBuffer()))
        : null;
      const out = [];
      for (const p of parsed.proofs) {
        const valid = await verifyMerkleProofBrowser(p.leafHash, p.proof, parsed.merkleRoot);
        const blockMatch = rawChunkHash ? rawChunkHash === p.leafHash.toLowerCase() : null;
        out.push({ blockIndex: p.blockIndex, valid, blockMatch });
      }
      setProofResults(out);
    } catch (e) {
      setError((e as Error).message || "Invalid proof JSON.");
    }
  }

  return (
    <div className="space-y-8">
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
        {(
          [
            ["single", "Single File"],
            ["bulk", "Bulk / ZIP"],
            ["proof", "Selective Disclosure Proof"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setMode(k);
              setError("");
            }}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              mode === k ? "bg-blue-600 text-white" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "bulk" && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">Bulk / ZIP Verification</h2>
            <p className="text-xs text-slate-500">
              Select multiple files or a <code className="font-mono">.zip</code> archive. Everything is hashed in your browser and sent in batches of up to 20.
            </p>
          </div>
          <input
            type="file"
            multiple
            disabled={bulkBusy}
            onChange={(e) => onBulkSelect(e.target.files)}
            className="block w-full text-sm text-slate-700 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50 hover:file:bg-slate-100"
          />
          {bulkBusy && (
            <p className="flex items-center gap-2 text-xs text-slate-600">
              <Spinner className="w-4 h-4" /> {bulkProgress || "Hashing and verifying…"}
            </p>
          )}
          {bulkResults && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Verified {bulkResults.length} file(s): {bulkResults.filter((r) => r.authentic).length} authentic
                </span>
                <button
                  type="button"
                  onClick={exportBulkCsv}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Export CSV
                </button>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">File</th>
                      <th className="py-2 px-3">Result</th>
                      <th className="py-2 px-3">Matched / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bulkResults.map((r, i) => (
                      <tr key={`${r.name}-${i}`}>
                        <td className="py-2 px-3 font-medium text-slate-800">{r.name}</td>
                        <td className="py-2 px-3">
                          <Badge variant={r.authentic ? "emerald" : "rose"} size="sm">
                            {r.authentic ? (r.state === "superseded" ? "Superseded" : "Authentic") : "Failed"}
                          </Badge>
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {r.document?.title ?? r.reason ?? "No matching Merkle root"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        </div>
      )}

      {mode === "proof" && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">Client-Side Selective Disclosure Verifier</h2>
            <p className="text-xs text-slate-500">
              Verify a downloaded Proof JSON directly in your browser against its Merkle root—no server call or other blocks required.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="font-semibold text-slate-700">Load Proof JSON file:</label>
            <input
              type="file"
              accept="application/json,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setProofJsonText(await f.text());
              }}
              className="text-xs"
            />
          </div>
          <textarea
            rows={5}
            value={proofJsonText}
            onChange={(e) => setProofJsonText(e.target.value)}
            placeholder='{"merkleRoot":"...","proofs":[{"blockIndex":0,"leafHash":"...","proof":[...]}]}'
            className="w-full p-3 rounded-lg border border-slate-300 font-mono text-xs"
          />
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="font-semibold text-slate-700">Optional raw block file (to check leaf hash):</label>
            <input
              type="file"
              onChange={(e) => setBlockBytesFile(e.target.files?.[0] ?? null)}
              className="text-xs"
            />
          </div>
          <button
            type="button"
            onClick={onVerifyProofJson}
            disabled={!proofJsonText.trim()}
            className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
          >
            Verify Proof in Browser
          </button>
          {proofResults && (
            <ul className="space-y-2 text-xs">
              {proofResults.map((pr) => (
                <li
                  key={pr.blockIndex}
                  className={`p-3 rounded-lg border ${
                    pr.valid && pr.blockMatch !== false
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-rose-50 border-rose-200 text-rose-900"
                  }`}
                >
                  Block #{pr.blockIndex}: Merkle path {pr.valid ? "VALID" : "INVALID"}
                  {pr.blockMatch !== null && ` • Raw block bytes ${pr.blockMatch ? "MATCH leafHash" : "DO NOT match leafHash"}`}
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        </div>
      )}

      {mode === "single" && (
      <>
      {/* Upload & Verification Input Form */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
        {/* Drag and Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-8 sm:p-12 text-center cursor-pointer transition-all duration-150 ${
            isDragging
              ? "border-blue-600 bg-blue-50/60"
              : file
              ? "border-emerald-400 bg-emerald-50/20"
              : "border-slate-300 hover:border-blue-500 hover:bg-slate-50/60"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            className="sr-only"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
              setError("");
            }}
          />

          {file ? (
            <div className="flex flex-col items-center justify-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shadow-xs">
                <FileTextIcon className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <p className="font-bold text-slate-900 text-base sm:text-lg">
                  {file.name}
                </p>
                <p className="text-xs text-slate-500 font-medium">
                  {formatFileSize(file.size)} • Candidate file selected
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  resetAll();
                }}
                className="text-xs text-rose-600 hover:text-rose-700 font-semibold underline pt-2"
              >
                Change or remove file
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 mb-1">
                <UploadCloudIcon className="w-7 h-7" />
              </div>
              <p className="font-semibold text-slate-900 text-base">
                Drop your document here or{" "}
                <span className="text-blue-600 underline">browse computer</span>
              </p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Any file type supported. The file is digested in memory to compute its SHA-256 Merkle tree and immediately discarded.
              </p>
            </div>
          )}
        </div>

        {/* Optional Document ID Parameter */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="documentId"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              Document ID (Optional)
            </label>
            <span className="text-[11px] text-slate-400">
              Helps locate byte-level tampering in small single-chunk files
            </span>
          </div>
          <div className="relative">
            <input
              id="documentId"
              type="text"
              value={documentId}
              onChange={(e) => setDocumentId(e.target.value)}
              placeholder="e.g. cm2v7x9… (Target Document ID)"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-slate-300 bg-white text-slate-900 placeholder-slate-400 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition"
            />
            {documentId && (
              <button
                type="button"
                onClick={() => setDocumentId("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                aria-label="Clear document ID"
              >
                <XIcon className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Action Button */}
        <button
          type="button"
          onClick={verify}
          disabled={!file || busy}
          className="w-full flex items-center justify-center gap-2 px-6 py-3.5 min-h-[48px] rounded-lg bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-base shadow-sm transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy ? (
            <>
              <Spinner className="w-5 h-5 text-white" />
              Computing Merkle Proofs & Comparing Digests…
            </>
          ) : (
            <>
              <ShieldCheckIcon className="w-5 h-5" />
              Verify Document Integrity
            </>
          )}
        </button>

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm shadow-xs animate-fadeIn"
          >
            <AlertCircleIcon className="w-5 h-5 flex-shrink-0 text-rose-600 mt-0.5" />
            <div className="flex-1 font-medium">{error}</div>
            <button
              onClick={() => setError("")}
              className="p-1 text-rose-500 hover:text-rose-700"
              aria-label="Dismiss error"
            >
              <XIcon className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Verification Result Display */}
      {result && (
        <section
          role="status"
          aria-live="polite"
          className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 animate-fadeIn"
        >
                    <VerifyStateBanner result={result} />
          {result.authentic ? (
            /* AUTHENTIC RESULT (Crisp Emerald Green) */
            <div className="p-6 rounded-xl bg-emerald-50/90 border border-emerald-300 text-emerald-950 space-y-4">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0 shadow-md">
                  <ShieldCheckIcon className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xl font-extrabold text-emerald-900 tracking-tight">
                      Document Verified Authentic
                    </h3>
                    <Badge variant="emerald" size="sm" icon="check">
                      Cryptographically Valid
                    </Badge>
                  </div>
                  <p className="text-sm text-emerald-800 leading-relaxed">
                    This file exactly matches an attested record registered in the cryptographic ledger.
                  </p>
                </div>
              </div>

              {result.document && (
                <div className="bg-white/80 border border-emerald-200 rounded-lg p-4 space-y-2 text-xs sm:text-sm text-slate-800">
                  <div className="flex justify-between border-b border-emerald-100 pb-2">
                    <span className="text-slate-500 font-medium">Matched Document:</span>
                    <span className="font-bold text-slate-900">
                      {result.document.title}
                      {result.document.status && (
                        <span className="ml-2 px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-100 text-slate-700">
                          {result.document.status}
                        </span>
                      )}
                    </span>
                  </div>
                  {result.document.registeredAt && (
                    <div className="flex justify-between pt-1">
                      <span className="text-slate-500 font-medium">Attestation Timestamp:</span>
                      <span className="font-semibold text-slate-900">
                        {new Date(result.document.registeredAt).toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {result.signatures && result.signatures.length > 0 && (
                <div className="bg-white/90 border border-emerald-200 rounded-lg p-4 space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                    Cryptographic Signatures ({result.signatures.length})
                  </h4>
                  <ul className="divide-y divide-emerald-100 text-xs">
                    {result.signatures.map((sig, i) => (
                      <li key={`${sig.requestId}-${i}`} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900">{sig.signerEmail}</span>
                          <span className="ml-2 text-slate-500">
                            signed {new Date(sig.signedAt).toLocaleString()}
                          </span>
                          <span className="ml-2 text-[11px] text-slate-400">({sig.requestStatus})</span>
                        </div>
                        <Badge variant={sig.valid ? "emerald" : "rose"} size="sm">
                          {sig.valid ? "Ed25519 Signature Valid" : "Invalid Signature"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            /* NOT AUTHENTIC / TAMPERED RESULT (Crimson/Amber) */
            <div className="p-6 rounded-xl bg-rose-50/90 border border-rose-300 text-rose-950 space-y-5">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-rose-600 text-white flex items-center justify-center flex-shrink-0 shadow-md">
                  <ShieldAlertIcon className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xl font-extrabold text-rose-950 tracking-tight">
                      Verification Failed: Document Not Authentic
                    </h3>
                    <Badge variant="rose" size="sm" icon="shield-alert">
                      Tamper / Unregistered Alert
                    </Badge>
                  </div>
                  <p className="text-sm text-rose-800 leading-relaxed">
                    No registered document matches this candidate file's exact SHA-256 Merkle root.
                  </p>
                </div>
              </div>

              {/* Sub-block Tampering Diagnostic */}
              {result.closestMatch ? (
                <div className="bg-white border border-rose-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h4 className="text-xs uppercase font-bold tracking-wider text-rose-700">
                        Tampering Diagnostic Report
                      </h4>
                      <p className="text-sm font-semibold text-slate-900 mt-0.5">
                        Closest Attested Document: “{result.closestMatch.title}”
                      </p>
                    </div>
                    <span className="text-xs font-mono bg-rose-100 text-rose-800 px-2 py-0.5 rounded border border-rose-200">
                      {result.closestMatch.tamperedBlocks.length} modified block(s)
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Merkle leaf chunk comparison revealed differences between the candidate file ({result.closestMatch.candidateBlocks} blocks) and the registered record ({result.closestMatch.storedBlocks} blocks).
                  </p>

                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Modified Byte Ranges:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                      {result.closestMatch.tamperedBlocks.map((b) => (
                        <div
                          key={b.index}
                          className="flex items-center justify-between p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-mono"
                        >
                          <span className="font-bold text-rose-900">Block #{b.index}</span>
                          <span className="text-rose-700">
                            {b.byteStart !== null
                              ? `bytes ${b.byteStart.toLocaleString()}–${b.byteEnd?.toLocaleString()}`
                              : "extra block"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-white/80 border border-rose-200 rounded-lg p-4 text-xs text-slate-600">
                  <p>
                    No similar documents share matching Merkle leaves with this file. This file has either not been registered with Vault or is a completely distinct asset.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Computed Cryptographic Fingerprint */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center gap-2">
              <LayersIcon className="w-4 h-4 text-slate-600" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Computed Candidate Cryptographic Fingerprint
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-500">
                    Candidate SHA-256
                  </span>
                  <CopyButton text={result.computed.fileHash} />
                </div>
                <div className="font-mono text-xs text-slate-800 break-all select-all">
                  {result.computed.fileHash}
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-500">
                    Candidate Merkle Root ({result.computed.blocks} blocks)
                  </span>
                  <CopyButton text={result.computed.merkleRoot} />
                </div>
                <div className="font-mono text-xs text-slate-800 break-all select-all">
                  {result.computed.merkleRoot}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
      </>
      )}
    </div>
  );
}

export default function VerifyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-8">
        {/* Header Section */}
        <div className="text-center space-y-3 max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold">
            <ShieldCheckIcon className="w-4 h-4 text-emerald-600" />
            Public Cryptographic Verification
          </div>

          <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            Verify Document Authenticity
          </h1>

          <p className="text-sm text-slate-600 leading-relaxed">
            Verify any candidate file against SHA-256 Merkle proofs without exposing sensitive document content.
          </p>

          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 pt-1">
            <LockIcon className="w-3.5 h-3.5 text-slate-400" />
            <span>Privacy: your file is hashed in your browser. Only its hashes are sent to the server and the file never leaves your device.</span>
          </div>
        </div>

        {/* Verification Form wrapped in Suspense for useSearchParams */}
        <Suspense
          fallback={
            <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-xs text-center text-slate-400">
              <Spinner className="w-6 h-6 mx-auto mb-2 text-blue-600" />
              Loading verification interface…
            </div>
          }
        >
          <VerifyForm />
        </Suspense>

        {/* Security Architecture Details */}
        <div className="pt-6 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-500">
          <div className="flex items-start gap-2.5">
            <CheckIcon className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-800">Chunk-Level Integrity:</span>{" "}
              Detects if even a single character or byte has changed.
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <CheckIcon className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-800">Zero File Storage:</span> Original
              file bytes are never written to disk or sent to external servers.
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <CheckIcon className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-800">Tamper Localization:</span> Pinpoints
              exact altered block ranges when matching against existing records.
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
