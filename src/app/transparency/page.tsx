"use client";

import { FormEvent, useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Badge } from "@/components/Badge";
import { CopyButton } from "@/components/CopyButton";
import { AlertCircleIcon, CheckIcon, ShieldCheckIcon, Spinner } from "@/components/Icons";

interface HeadEntry {
  docIdHash: string;
  seq: number;
  headHash: string;
  timestamp: string;
}

interface Checkpoint {
  id: string;
  day: string;
  merkleRoot: string;
  entryCount: number;
  signature: string;
  publicKey: string;
  signatureValid: boolean;
  createdAt: string;
}

interface VerifyAnchorResult {
  included: boolean;
  proofValid: boolean;
  signatureValid: boolean;
  entry: HeadEntry | null;
  proof: { position: "left" | "right"; hash: string }[];
  checkpoint: {
    day: string;
    merkleRoot: string;
    entryCount: number;
    publicKey: string;
    signature: string;
  };
}

export default function TransparencyPage() {
  const [heads, setHeads] = useState<HeadEntry[]>([]);
  const [latest, setLatest] = useState<Checkpoint | null>(null);
  const [loading, setLoading] = useState(true);
  const [docInput, setDocInput] = useState("");
  const [seqInput, setSeqInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyAnchorResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/transparency")
      .then((r) => r.json())
      .then((json) => {
        if (json?.success) {
          setHeads(json.data.recentHeads ?? []);
          setLatest(json.data.latestCheckpoint ?? null);
        } else {
          setError(json?.error?.message ?? "Failed to load transparency log");
        }
      })
      .catch(() => setError("Network error loading transparency log"))
      .finally(() => setLoading(false));
  }, []);

  async function onVerifyAnchor(e: FormEvent) {
    e.preventDefault();
    const val = docInput.trim();
    if (!val) return;
    setVerifying(true);
    setError("");
    setVerifyResult(null);
    try {
      const isHash = /^[0-9a-f]{64}$/i.test(val);
      let docIdHash = val.toLowerCase();
      if (!isHash) {
        const bytes = new TextEncoder().encode(val);
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        docIdHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      }
      const params = new URLSearchParams({ docIdHash });
      if (seqInput.trim()) params.set("seq", seqInput.trim());
      const res = await fetch(`/api/transparency/verify?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error?.message ?? "Verification failed");
      setVerifyResult(json.data as VerifyAnchorResult);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <header className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold">
            <ShieldCheckIcon className="w-4 h-4 text-emerald-600" />
            Public Transparency Log
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Chain-Head Anchors &amp; Signed Checkpoints</h1>
          <p className="text-sm text-slate-500">
            Lists recent audit chain heads by hashed document ID only (no document titles or raw IDs), anchored into a daily Ed25519-signed Merkle root.
          </p>
        </header>

        {error && (
          <div role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
            <AlertCircleIcon className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner className="w-4 h-4" /> Loading transparency log…</p>
        ) : (
          <>
            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">Latest Signed Checkpoint</h2>
                {latest ? (
                  <Badge variant={latest.signatureValid ? "emerald" : "rose"} size="sm">
                    {latest.signatureValid ? "Ed25519 Checkpoint Signature Valid" : "Invalid Checkpoint Signature"}
                  </Badge>
                ) : (
                  <Badge variant="amber" size="sm">No checkpoints published yet</Badge>
                )}
              </div>

              {latest && (
                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <span className="text-slate-500 block">Checkpoint Day (UTC)</span>
                    <span className="font-bold text-slate-900">{latest.day} ({latest.entryCount} heads)</span>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <span className="text-slate-500 block">Server Ed25519 Public Key</span>
                    <span className="font-mono text-slate-800 break-all">{latest.publicKey}</span>
                  </div>
                  <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-slate-500 block">Daily Merkle Root</span>
                      <span className="font-mono text-slate-800 break-all">{latest.merkleRoot}</span>
                    </div>
                    <CopyButton text={latest.merkleRoot} title="Copy checkpoint root" />
                  </div>
                </div>
              )}

              <form onSubmit={onVerifyAnchor} className="pt-3 border-t border-slate-100 space-y-3">
                <h3 className="text-sm font-semibold text-slate-800">Verify an Anchor Against Latest Checkpoint</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={docInput}
                    onChange={(e) => setDocInput(e.target.value)}
                    placeholder="Document ID or 64-hex docIdHash"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={seqInput}
                    onChange={(e) => setSeqInput(e.target.value)}
                    placeholder="Seq (optional)"
                    className="w-32 px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                  <button
                    type="submit"
                    disabled={verifying || !docInput.trim()}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {verifying && <Spinner className="w-3.5 h-3.5" />} Verify inclusion
                  </button>
                </div>

                {verifyResult && (
                  <div
                    role="status"
                    className={`rounded-lg border p-3 text-xs space-y-1 ${
                      verifyResult.included && verifyResult.proofValid && verifyResult.signatureValid
                        ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                        : "bg-rose-50 border-rose-200 text-rose-900"
                    }`}
                  >
                    <p className="font-semibold flex items-center gap-1.5">
                      <CheckIcon className="w-4 h-4" />
                      {verifyResult.included && verifyResult.proofValid && verifyResult.signatureValid
                        ? `Included in checkpoint ${verifyResult.checkpoint.day} (${verifyResult.proof.length}-step Merkle proof + Ed25519 signature valid).`
                        : "Anchor was not found in the latest checkpoint or proof/signature failed."}
                    </p>
                    {verifyResult.entry && (
                      <p className="font-mono">
                        Head seq #{verifyResult.entry.seq}: {verifyResult.entry.headHash}
                      </p>
                    )}
                  </div>
                )}
              </form>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-3">
              <h2 className="text-base font-bold text-slate-900">Recent Chain-Head Anchors ({heads.length})</h2>
              {heads.length === 0 ? (
                <p className="text-xs text-slate-500">No chain heads recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">docIdHash (SHA-256)</th>
                        <th className="py-2 px-3">Seq</th>
                        <th className="py-2 px-3">Head Hash</th>
                        <th className="py-2 px-3">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {heads.map((h, i) => (
                        <tr key={`${h.docIdHash}-${i}`}>
                          <td className="py-2 px-3">{h.docIdHash.slice(0, 14)}…{h.docIdHash.slice(-8)}</td>
                          <td className="py-2 px-3">#{h.seq}</td>
                          <td className="py-2 px-3">{h.headHash.slice(0, 14)}…{h.headHash.slice(-8)}</td>
                          <td className="py-2 px-3 font-sans text-slate-500">{new Date(h.timestamp).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
