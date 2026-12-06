"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { useAuth } from "@/context/AuthContext";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Badge } from "@/components/Badge";
import { CopyButton } from "@/components/CopyButton";
import {
  clearStoredSigningKey,
  generateEd25519Keypair,
  loadStoredSigningKey,
  saveStoredSigningKey,
  type StoredSigningKey,
} from "@/lib/crypto/signing-browser";
import { AlertCircleIcon, CheckIcon, LockIcon, Spinner } from "@/components/Icons";

interface ServerKey {
  id: string;
  publicKey: string;
  createdAt: string;
  revokedAt: string | null;
}

export default function KeysPage() {
  const { user, loading: authLoading } = useAuth();
  const [keys, setKeys] = useState<ServerKey[]>([]);
  const [activeKey, setActiveKey] = useState<ServerKey | null>(null);
  const [localKey, setLocalKey] = useState<StoredSigningKey | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const userId = user?.id ?? "";

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError("");
    try {
      const res = await api<{ keys: ServerKey[]; activeKey: ServerKey | null }>("/api/keys");
      setKeys(res.keys);
      setActiveKey(res.activeKey);
      setLocalKey(loadStoredSigningKey(userId));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (userId) load();
    else if (!authLoading) setLoading(false);
  }, [userId, authLoading, load]);

  function downloadKey(k: StoredSigningKey) {
    const blob = new Blob([JSON.stringify(k, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vault-ed25519-${k.publicKey.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onGenerate() {
    if (!userId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const generated = await generateEd25519Keypair();
      await api("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ publicKey: generated.publicKey }),
      });
      saveStoredSigningKey(userId, generated);
      setLocalKey(generated);
      downloadKey(generated);
      setNotice("New Ed25519 keypair generated in your browser, registered, and downloaded for backup.");
      await load();
    } catch (err) {
      setError((err as Error).message || "Could not generate keypair.");
    } finally {
      setBusy(false);
    }
  }

  async function onImportFile(file: File | null) {
    if (!file || !userId) return;
    setError("");
    setNotice("");
    try {
      const parsed = JSON.parse(await file.text()) as Partial<StoredSigningKey>;
      if (parsed.algorithm !== "Ed25519" || !parsed.publicKey || !parsed.privateKeyPkcs8) {
        throw new Error("Invalid Vault Ed25519 key file.");
      }
      if (activeKey && parsed.publicKey !== activeKey.publicKey) {
        throw new Error("This key file does not match your currently registered public key.");
      }
      const key: StoredSigningKey = {
        algorithm: "Ed25519",
        publicKey: parsed.publicKey,
        privateKeyPkcs8: parsed.privateKeyPkcs8,
        createdAt: parsed.createdAt ?? new Date().toISOString(),
      };
      saveStoredSigningKey(userId, key);
      setLocalKey(key);
      setNotice("Private key loaded into this browser's local storage.");
    } catch (err) {
      setError((err as Error).message || "Could not import key file.");
    }
  }

  async function onRevoke(id: string) {
    if (!userId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/keys/${id}`, { method: "DELETE" });
      clearStoredSigningKey(userId);
      setLocalKey(null);
      setNotice("Signing key revoked.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const localMatchesActive = !!activeKey && !!localKey && localKey.publicKey === activeKey.publicKey;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Signing Keys (Ed25519)</h1>
            <p className="text-sm text-slate-500">
              Private keys are generated in your browser and never leave your device. Only your public key is stored on Vault.
            </p>
          </div>
          <Link
            href="/signing"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Go to Signing Inbox
          </Link>
        </header>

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
          <p className="flex items-center gap-2 text-slate-500 text-sm">
            <Spinner className="w-4 h-4" /> Loading key status…
          </p>
        ) : !user ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
            Please <Link href="/login" className="text-indigo-600 font-semibold">sign in</Link> to manage your signing keys.
          </div>
        ) : (
          <>
            <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <LockIcon className="w-4 h-4 text-indigo-600" />
                  <h2 className="text-base font-bold text-slate-900">Active Signing Key</h2>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onGenerate}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50"
                >
                  {busy && <Spinner className="w-4 h-4" />}
                  {activeKey ? "Rotate & Generate New Keypair" : "Generate & Register Keypair"}
                </button>
              </div>

              {activeKey ? (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="emerald" size="sm">Registered</Badge>
                      <Badge variant={localMatchesActive ? "blue" : "amber"} size="sm">
                        {localMatchesActive ? "Private key loaded in browser" : "Private key not in this browser"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      {localMatchesActive && localKey && (
                        <button
                          type="button"
                          onClick={() => downloadKey(localKey)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-300 bg-white hover:bg-slate-100"
                        >
                          Download backup (.json)
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRevoke(activeKey.id)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-md border border-rose-300 text-rose-700 bg-white hover:bg-rose-50"
                      >
                        Revoke
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded p-2.5 text-xs font-mono text-slate-800 break-all">
                    <span>{activeKey.publicKey}</span>
                    <CopyButton text={activeKey.publicKey} title="Copy public key" />
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-600">
                  No active Ed25519 key registered yet. Click &ldquo;Generate &amp; Register Keypair&rdquo; to create one locally.
                </p>
              )}

              <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-500">
                  Switching browsers? Import your downloaded <code className="font-mono">.json</code> key file into local storage:
                </div>
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => onImportFile(e.target.files?.[0] ?? null)}
                  className="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:text-xs file:font-semibold"
                />
              </div>
            </section>

            {keys.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Key History</h2>
                <ul className="divide-y divide-slate-100 text-xs">
                  {keys.map((k) => (
                    <li key={k.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <code className="font-mono text-slate-700">{k.publicKey.slice(0, 18)}…{k.publicKey.slice(-8)}</code>
                      <div className="flex items-center gap-3 text-slate-500">
                        <span>Created {new Date(k.createdAt).toLocaleDateString()}</span>
                        {k.revokedAt ? (
                          <Badge variant="rose" size="sm">Revoked</Badge>
                        ) : (
                          <Badge variant="emerald" size="sm">Active</Badge>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
