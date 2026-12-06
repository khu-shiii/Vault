"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { CopyButton } from "./CopyButton";
import { AlertCircleIcon, CheckIcon, Spinner } from "./Icons";

interface ProofItem {
  blockIndex: number;
  leafHash: string;
  chunkOffset: number;
  chunkSize: number;
  proof: { position: "left" | "right"; hash: string }[];
}

interface ProofBundle {
  documentId: string;
  merkleRoot: string;
  totalBlocks: number;
  proofs: ProofItem[];
}

export function SelectiveDisclosurePanel({
  documentId,
  blockCount,
  isPublic,
  canModify,
  onPublicChange,
}: {
  documentId: string;
  blockCount: number;
  isPublic: boolean;
  canModify: boolean;
  onPublicChange: (next: boolean) => void;
}) {
  const [blocksInput, setBlocksInput] = useState("0");
  const [bundle, setBundle] = useState<ProofBundle | null>(null);
  const [busy, setBusy] = useState(false);
  const [badgeBusy, setBadgeBusy] = useState(false);
  const [error, setError] = useState("");

  async function generateProof() {
    setBusy(true);
    setError("");
    try {
      const res = await api<ProofBundle>(
        `/api/documents/${encodeURIComponent(documentId)}/proof?blocks=${encodeURIComponent(blocksInput.trim())}`
      );
      setBundle(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function downloadProof() {
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vault-proof-${bundle.documentId.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function togglePublic() {
    setBadgeBusy(true);
    setError("");
    try {
      const res = await api<{ isPublic: boolean }>(`/api/documents/${encodeURIComponent(documentId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isPublic: !isPublic }),
      });
      onPublicChange(res.isPublic);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBadgeBusy(false);
    }
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const imgSnippet = `<img src="${origin}/badge/${documentId}.svg" alt="Verified by Vault" />`;
  const iframeSnippet = `<iframe src="${origin}/badge/${documentId}" width="360" height="110" style="border:0;" title="Verified by Vault"></iframe>`;

  return (
    <section className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 sm:p-6 space-y-6">
      <div className="space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Selective Disclosure (Merkle Inclusion Proofs)</h2>
          <p className="text-xs text-slate-500 mt-1">
            Generate a Merkle inclusion proof for specific block indexes (0 to {Math.max(0, blockCount - 1)}) so a third party can verify those blocks against the root without seeing the rest of the document.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            aria-label="Block indexes"
            value={blocksInput}
            onChange={(e) => setBlocksInput(e.target.value)}
            placeholder="e.g. 0, 2"
            className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
          />
          <button
            type="button"
            disabled={busy || !blocksInput.trim()}
            onClick={generateProof}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50"
          >
            {busy && <Spinner className="w-3.5 h-3.5" />} Generate proof
          </button>
          {bundle && (
            <button
              type="button"
              onClick={downloadProof}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Download Proof JSON
            </button>
          )}
        </div>

        {bundle && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs space-y-1.5">
            <p className="font-semibold text-emerald-900 flex items-center gap-1.5">
              <CheckIcon className="w-4 h-4 text-emerald-600" />
              Generated {bundle.proofs.length} inclusion proof(s) against root {bundle.merkleRoot.slice(0, 12)}…
            </p>
            <ul className="space-y-1 text-slate-700 font-mono">
              {bundle.proofs.map((p) => (
                <li key={p.blockIndex}>
                  Block #{p.blockIndex} ({p.chunkOffset}–{p.chunkOffset + p.chunkSize} B) • {p.proof.length} sibling(s)
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="border-t border-slate-100 pt-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Embeddable Verification Badge</h3>
            <p className="text-xs text-slate-500">
              Private by default. Enable public badge access to allow external sites to display &ldquo;Verified by Vault&rdquo;.
            </p>
          </div>
          {canModify && (
            <button
              type="button"
              disabled={badgeBusy}
              onClick={togglePublic}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                isPublic
                  ? "bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100"
                  : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
              }`}
            >
              {badgeBusy ? "Saving…" : isPublic ? "Public Badge: ON" : "Public Badge: OFF"}
            </button>
          )}
        </div>

        {isPublic && (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/badge/${documentId}.svg`} alt="Verified by Vault" className="h-6" />
            </div>
            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded p-2 font-mono text-[11px] break-all">
              <span>{imgSnippet}</span>
              <CopyButton text={imgSnippet} title="Copy image snippet" />
            </div>
            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded p-2 font-mono text-[11px] break-all">
              <span>{iframeSnippet}</span>
              <CopyButton text={iframeSnippet} title="Copy iframe snippet" />
            </div>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-2 text-xs text-rose-700">
          <AlertCircleIcon className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}
