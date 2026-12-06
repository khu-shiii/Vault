"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useAuth } from "@/context/AuthContext";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Spinner } from "@/components/Icons";

interface UsageSummary {
  plan: string;
  limits: {
    monthlyUploadLimit: number;
    monthlyVerifyLimit: number;
    monthlyBytesLimit: string;
  };
  currentMonth: string;
  current: {
    month: string;
    uploadsCount: number;
    verificationsCount: number;
    bytesProcessed: string;
    blocksCount: number;
    storageSavedBytes: string;
  };
  history: {
    month: string;
    uploadsCount: number;
    verificationsCount: number;
    bytesProcessed: string;
    blocksCount: number;
  }[];
}

function formatBytes(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function QuotaBar({ label, used, limit, format }: { label: string; used: number; limit: number; format?: (v: number) => string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold text-slate-900">{label}</span>
        <span className="text-xs font-medium text-slate-600">
          {format ? format(used) : used.toLocaleString()} / {format ? format(limit) : limit.toLocaleString()} ({pct}%)
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${pct >= 90 ? "bg-rose-600" : pct >= 75 ? "bg-amber-500" : "bg-indigo-600"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function UsagePage() {
  const { user, loading: authLoading } = useAuth();
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      if (!authLoading) setLoading(false);
      return;
    }
    api<{ usage: UsageSummary }>("/api/usage")
      .then((d) => setUsage(d.usage))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [user, authLoading]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Usage &amp; Quotas</h1>
            <p className="text-sm text-slate-600 mt-1">Monthly attestation, verification, and storage-free metrics for your organization.</p>
          </div>
          {usage && (
            <span className="rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-xs font-semibold text-indigo-700">
              {usage.plan} Plan · {usage.currentMonth}
            </span>
          )}
        </div>

        {error && <p role="alert" className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{error}</p>}

        {loading || authLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500"><Spinner className="w-4 h-4" /> Loading usage…</div>
        ) : !usage ? (
          <p className="p-4 rounded-lg bg-white border border-slate-200 text-sm text-slate-700">Sign in to view organization usage.</p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <QuotaBar label="Monthly Uploads" used={usage.current.uploadsCount} limit={usage.limits.monthlyUploadLimit} />
              <QuotaBar label="Monthly Verifications" used={usage.current.verificationsCount} limit={usage.limits.monthlyVerifyLimit} />
              <QuotaBar
                label="Monthly Attested Volume"
                used={Number(usage.current.bytesProcessed)}
                limit={Number(usage.limits.monthlyBytesLimit)}
                format={(v) => formatBytes(v)}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Storage-Free Savings</p>
                <p className="mt-1 text-2xl font-bold text-emerald-700">{formatBytes(usage.current.storageSavedBytes)}</p>
                <p className="mt-1 text-xs text-slate-600">Raw document bytes attested via Merkle hashes without storing files on disk.</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Merkle Blocks Anchored</p>
                <p className="mt-1 text-2xl font-bold text-slate-900">{usage.current.blocksCount.toLocaleString()}</p>
                <p className="mt-1 text-xs text-slate-600">256 KB cryptographic leaf blocks processed this month.</p>
              </div>
            </div>

            <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Month</th>
                    <th className="px-4 py-3">Uploads</th>
                    <th className="px-4 py-3">Verifications</th>
                    <th className="px-4 py-3">Attested Volume</th>
                    <th className="px-4 py-3">Merkle Blocks</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.history.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-slate-500">No usage recorded yet.</td></tr>
                  ) : (
                    usage.history.map((row) => (
                      <tr key={row.month} className="border-t border-slate-100">
                        <td className="px-4 py-3 font-medium text-slate-900">{row.month}</td>
                        <td className="px-4 py-3">{row.uploadsCount}</td>
                        <td className="px-4 py-3">{row.verificationsCount}</td>
                        <td className="px-4 py-3">{formatBytes(row.bytesProcessed)}</td>
                        <td className="px-4 py-3">{row.blocksCount}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
