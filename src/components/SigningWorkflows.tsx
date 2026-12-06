"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { Badge } from "./Badge";
import { loadStoredSigningKey, signWithPrivateKey } from "@/lib/crypto/signing-browser";
import { AlertCircleIcon, CheckIcon, Spinner } from "./Icons";

interface SignerOption {
  id: string;
  email: string;
  role: string;
  hasActiveKey: boolean;
}

interface SlotRow {
  id: string;
  signerUserId: string;
  signerEmail: string;
  signerRole: string;
  order: number;
  status: "PENDING" | "SIGNED" | "DECLINED";
  signedAt: string | null;
  declinedReason: string | null;
}

interface SigningRequestRow {
  id: string;
  merkleRoot: string;
  mode: "SEQUENTIAL" | "PARALLEL";
  threshold: number;
  status: "PENDING" | "PARTIALLY_SIGNED" | "COMPLETE" | "CANCELLED" | "EXPIRED";
  deadline: string | null;
  createdAt: string;
  createdBy: { id: string; email: string };
  signedCount: number;
  canSignNow: boolean;
  slots: SlotRow[];
}

export function SigningWorkflows({
  documentId,
  currentUserId,
  currentUserRole,
  canCreate,
  onSignedAudit,
}: {
  documentId: string;
  currentUserId?: string;
  currentUserRole?: string;
  canCreate: boolean;
  onSignedAudit?: (entry: any) => void;
}) {
  const [requests, setRequests] = useState<SigningRequestRow[]>([]);
  const [signers, setSigners] = useState<SignerOption[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mode, setMode] = useState<"PARALLEL" | "SEQUENTIAL">("PARALLEL");
  const [threshold, setThreshold] = useState(1);
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api<{ signingRequests: SigningRequestRow[] }>(`/api/documents/${documentId}/signing-requests`);
      setRequests(res.signingRequests);
      if (canCreate) {
        const s = await api<{ signers: SignerOption[] }>("/api/signing-requests/signers");
        setSigners(s.signers);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }, [documentId, canCreate]);

  useEffect(() => {
    load();
  }, [load]);

  function toggleSigner(id: string) {
    setSelectedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      setThreshold((t) => Math.max(1, Math.min(t, next.length || 1)));
      return next;
    });
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/documents/${documentId}/signing-requests`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          signerIds: selectedIds,
          mode,
          threshold,
          deadline: deadline ? new Date(deadline).toISOString() : undefined,
        }),
      });
      setDialogOpen(false);
      setSelectedIds([]);
      setDeadline("");
      setNotice("Signing workflow created.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onSign(reqRow: SigningRequestRow) {
    if (!currentUserId) return;
    setActionId(reqRow.id);
    setError("");
    setNotice("");
    try {
      const key = loadStoredSigningKey(currentUserId);
      if (!key) {
        throw new Error("No private key found in this browser. Visit Keys to generate or import your key.");
      }
      const timestamp = new Date().toISOString();
      const signature = await signWithPrivateKey(key.privateKeyPkcs8, reqRow.merkleRoot, reqRow.id, timestamp);
      const res = await api<{ auditEntry?: any }>(`/api/signing-requests/${reqRow.id}/sign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signature, timestamp }),
      });
      if (res.auditEntry && onSignedAudit) onSignedAudit(res.auditEntry);
      setNotice("Signature verified and recorded on the audit chain.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionId(null);
    }
  }

  async function onDecline(id: string) {
    setActionId(id);
    setError("");
    setNotice("");
    try {
      await api(`/api/signing-requests/${id}/decline`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      setNotice("Signing request declined.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionId(null);
    }
  }

  async function onCancel(id: string) {
    setActionId(id);
    setError("");
    setNotice("");
    try {
      await api(`/api/signing-requests/${id}/cancel`, { method: "POST" });
      setNotice("Signing request cancelled.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionId(null);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Multi-Party Signing Workflows</h2>
          <p className="text-xs text-slate-500">
            Collect Ed25519 signatures over this document&apos;s Merkle root.{" "}
            <Link href="/keys" className="text-indigo-600 underline">Manage your key</Link>
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setDialogOpen((v) => !v)}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500"
          >
            {dialogOpen ? "Close dialog" : "Request signatures"}
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm">
          <AlertCircleIcon className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-start gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm">
          <CheckIcon className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{notice}</span>
        </p>
      )}

      {dialogOpen && (
        <form onSubmit={onCreate} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="sr-mode" className="block text-xs font-semibold text-slate-700 mb-1">Signing Order</label>
              <select
                id="sr-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as "PARALLEL" | "SEQUENTIAL")}
                className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="PARALLEL">PARALLEL (any order)</option>
                <option value="SEQUENTIAL">SEQUENTIAL (in selection order)</option>
              </select>
            </div>
            <div>
              <label htmlFor="sr-threshold" className="block text-xs font-semibold text-slate-700 mb-1">
                Threshold (of {selectedIds.length || 1})
              </label>
              <input
                id="sr-threshold"
                type="number"
                min={1}
                max={Math.max(1, selectedIds.length)}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value) || 1)}
                className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs"
              />
            </div>
            <div>
              <label htmlFor="sr-deadline" className="block text-xs font-semibold text-slate-700 mb-1">Deadline (optional)</label>
              <input
                id="sr-deadline"
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-700">Select signers from organization</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {signers.map((s) => {
                const idx = selectedIds.indexOf(s.id);
                const checked = idx !== -1;
                return (
                  <label
                    key={s.id}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-xs cursor-pointer ${
                      checked ? "border-indigo-500 bg-white" : "border-slate-200 bg-white/70"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input type="checkbox" checked={checked} onChange={() => toggleSigner(s.id)} />
                      <span className="truncate font-medium text-slate-800">
                        {checked && mode === "SEQUENTIAL" ? `#${idx + 1} ` : ""}
                        {s.email}
                      </span>
                    </span>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {s.hasActiveKey ? "Key ready" : "No key"}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || selectedIds.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50"
          >
            {busy && <Spinner className="w-3.5 h-3.5" />} Create signing request
          </button>
        </form>
      )}

      {requests.length === 0 ? (
        <p className="text-xs text-slate-500">No signing requests on this document yet.</p>
      ) : (
        <div className="space-y-4">
          {requests.map((r) => {
            const active = r.status === "PENDING" || r.status === "PARTIALLY_SIGNED";
            const canCancel = active && (currentUserRole === "ADMIN" || r.createdBy.id === currentUserId);
            return (
              <div key={r.id} className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge
                      variant={r.status === "COMPLETE" ? "emerald" : r.status === "CANCELLED" || r.status === "EXPIRED" ? "rose" : "blue"}
                      size="sm"
                    >
                      {r.status}
                    </Badge>
                    <span className="text-xs font-semibold text-slate-700">
                      {r.mode} • {r.signedCount}/{r.threshold} signed
                    </span>
                    {r.deadline && (
                      <span className="text-[11px] text-slate-500">
                        Due {new Date(r.deadline).toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {r.canSignNow && (
                      <>
                        <button
                          type="button"
                          disabled={actionId === r.id}
                          onClick={() => onSign(r)}
                          className="px-3 py-1.5 rounded-md bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50"
                        >
                          Sign now
                        </button>
                        <button
                          type="button"
                          disabled={actionId === r.id}
                          onClick={() => onDecline(r.id)}
                          className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        disabled={actionId === r.id}
                        onClick={() => onCancel(r.id)}
                        className="px-3 py-1.5 rounded-md border border-rose-200 bg-white text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                {/* Status timeline */}
                <ol className="space-y-2 border-l-2 border-slate-200 pl-4 ml-1">
                  {r.slots.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-mono text-slate-400 mr-1.5">#{s.order}</span>
                        <span className="font-medium text-slate-800">{s.signerEmail}</span>
                        {s.signedAt && (
                          <span className="ml-2 text-slate-500">signed {new Date(s.signedAt).toLocaleString()}</span>
                        )}
                        {s.declinedReason && (
                          <span className="ml-2 text-rose-600">({s.declinedReason})</span>
                        )}
                      </div>
                      <Badge variant={s.status === "SIGNED" ? "emerald" : s.status === "DECLINED" ? "rose" : "amber"} size="sm">
                        {s.status}
                      </Badge>
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
