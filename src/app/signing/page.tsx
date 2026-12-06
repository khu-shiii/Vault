"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { useAuth } from "@/context/AuthContext";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Badge } from "@/components/Badge";
import {
  loadStoredSigningKey,
  signWithPrivateKey,
  type StoredSigningKey,
} from "@/lib/crypto/signing-browser";
import { AlertCircleIcon, CheckIcon, LockIcon, Spinner } from "@/components/Icons";

interface SlotItem {
  id: string;
  signerUserId: string;
  signerEmail: string;
  signerRole: string;
  order: number;
  status: "PENDING" | "SIGNED" | "DECLINED";
  signedAt: string | null;
  declinedReason: string | null;
}

interface SigningReqItem {
  id: string;
  documentId: string;
  documentTitle: string;
  merkleRoot: string;
  mode: "SEQUENTIAL" | "PARALLEL";
  threshold: number;
  status: string;
  deadline: string | null;
  createdAt: string;
  createdBy: { id: string; email: string };
  signedCount: number;
  canSignNow: boolean;
  slots: SlotItem[];
}

export default function SigningInboxPage() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<"inbox" | "all">("inbox");
  const [requests, setRequests] = useState<SigningReqItem[]>([]);
  const [hasKey, setHasKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [uploadedKey, setUploadedKey] = useState<StoredSigningKey | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      const [reqs, keys] = await Promise.all([
        api<{ signingRequests: SigningReqItem[] }>(`/api/signing-requests?scope=${tab}`),
        api<{ activeKey: { id: string } | null }>("/api/keys"),
      ]);
      setRequests(reqs.signingRequests);
      setHasKey(!!keys.activeKey);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [user, tab]);

  useEffect(() => {
    if (user) load();
    else if (!authLoading) setLoading(false);
  }, [user, authLoading, load]);

  async function onSign(reqItem: SigningReqItem) {
    if (!user?.id) return;
    setBusyId(reqItem.id);
    setError("");
    setNotice("");
    try {
      const key = uploadedKey ?? loadStoredSigningKey(user.id);
      if (!key) {
        throw new Error("No private key found in this browser. Visit Keys to generate or import your key.");
      }
      const timestamp = new Date().toISOString();
      const signature = await signWithPrivateKey(key.privateKeyPkcs8, reqItem.merkleRoot, reqItem.id, timestamp);
      await api(`/api/signing-requests/${reqItem.id}/sign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signature, timestamp }),
      });
      setNotice(`Signed "${reqItem.documentTitle}" with Ed25519.`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function onDecline(id: string) {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      await api(`/api/signing-requests/${id}/decline`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: declineReason.trim() || undefined }),
      });
      setDeclineFor(null);
      setDeclineReason("");
      setNotice("Signing request declined.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function onLoadKeyFile(file: File | null) {
    if (!file) return;
    setError("");
    try {
      const parsed = JSON.parse(await file.text()) as StoredSigningKey;
      if (!parsed.privateKeyPkcs8) throw new Error("Invalid key file");
      setUploadedKey(parsed);
      setNotice("Loaded private key file in memory for this session.");
    } catch (err) {
      setError((err as Error).message || "Invalid key file");
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Signing Inbox</h1>
            <p className="text-sm text-slate-500">Review and cryptographically sign documents awaiting your signature.</p>
          </div>
          <Link
            href="/keys"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LockIcon className="w-4 h-4 text-indigo-600" /> Manage Signing Key
          </Link>
        </header>

        {!authLoading && user && !hasKey && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-3">
            <span>You have not registered an Ed25519 public key yet. Register one before signing.</span>
            <Link href="/keys" className="font-semibold underline">Set up signing key →</Link>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setTab("inbox")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${tab === "inbox" ? "bg-indigo-600 text-white" : "text-slate-600 hover:text-slate-900"}`}
            >
              Awaiting my signature
            </button>
            <button
              type="button"
              onClick={() => setTab("all")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${tab === "all" ? "bg-indigo-600 text-white" : "text-slate-600 hover:text-slate-900"}`}
            >
              All org workflows
            </button>
          </div>

          <label className="text-xs text-slate-600 flex items-center gap-2">
            <span>Optional key file:</span>
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => onLoadKeyFile(e.target.files?.[0] ?? null)}
              className="text-xs file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-300 file:bg-white file:text-xs"
            />
          </label>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
            <AlertCircleIcon className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div role="status" className="flex items-start gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
            <CheckIcon className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {authLoading || loading ? (
          <p className="flex items-center gap-2 text-slate-500 text-sm"><Spinner className="w-4 h-4" /> Loading workflows…</p>
        ) : requests.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            {tab === "inbox" ? "No documents are currently awaiting your signature." : "No signing workflows in your organization yet."}
          </div>
        ) : (
          <div className="space-y-4">
            {requests.map((r) => (
              <article key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/documents/${r.documentId}`} className="text-base font-bold text-slate-900 hover:text-indigo-600">
                        {r.documentTitle}
                      </Link>
                      <Badge variant={r.status === "COMPLETE" ? "emerald" : r.status === "CANCELLED" || r.status === "EXPIRED" ? "rose" : "blue"} size="sm">
                        {r.status}
                      </Badge>
                      <Badge variant="slate" size="sm">{r.mode}</Badge>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Progress: {r.signedCount} / {r.threshold} required signatures • Created by {r.createdBy.email}
                      {r.deadline ? ` • Due ${new Date(r.deadline).toLocaleString()}` : ""}
                    </p>
                  </div>

                  {r.canSignNow && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => onSign(r)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50"
                      >
                        {busyId === r.id && <Spinner className="w-3.5 h-3.5" />} Sign now
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => setDeclineFor(declineFor === r.id ? null : r.id)}
                        className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>

                {declineFor === r.id && (
                  <div className="flex flex-col sm:flex-row gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <input
                      type="text"
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                      placeholder="Optional decline reason"
                      className="flex-1 px-3 py-1.5 rounded-md border border-slate-300 text-xs bg-white"
                    />
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => onDecline(r.id)}
                      className="px-3 py-1.5 rounded-md bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                    >
                      Confirm decline
                    </button>
                  </div>
                )}

                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {r.slots.map((s) => (
                    <li key={s.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-800 truncate">#{s.order} {s.signerEmail}</p>
                        {s.signedAt && <p className="text-[11px] text-slate-500">{new Date(s.signedAt).toLocaleString()}</p>}
                        {s.declinedReason && <p className="text-[11px] text-rose-600 truncate">{s.declinedReason}</p>}
                      </div>
                      <Badge variant={s.status === "SIGNED" ? "emerald" : s.status === "DECLINED" ? "rose" : "amber"} size="sm">
                        {s.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
