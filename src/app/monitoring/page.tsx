"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { useAuth } from "@/context/AuthContext";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Badge } from "@/components/Badge";
import { AlertCircleIcon, CheckIcon, Spinner } from "@/components/Icons";

interface MonitoringState {
  retention: { retentionDays: number | null; expiringWindowDays: number; reminderOffsetsDays: number[] };
  notifications: {
    emailEnabled: boolean;
    emailRecipients: string[];
    slackEnabled: boolean;
    slackWebhookUrl: string | null;
    events: Record<string, boolean>;
  };
  alertRules: { id: string; name: string; type: string; threshold: number; windowMinutes: number; enabled: boolean }[];
  alertEvents: { id: string; type: string; severity: string; message: string; createdAt: string }[];
  tamperAlerts: { id: string; documentId: string; reason: string; createdAt: string; document?: { title: string } }[];
}

const EVENT_KEYS = [
  ["upload", "Document uploaded"],
  ["signature_requested", "Signature requested"],
  ["signature_completed", "Signing completed"],
  ["failed_verification", "Alert rule triggered (failed verifications)"],
  ["tamper_alert", "Tamper alert detected"],
  ["expiry", "Expiry / reminder"],
] as const;

export default function MonitoringPage() {
  const { user, loading: authLoading } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [data, setData] = useState<MonitoringState | null>(null);
  const [retentionDays, setRetentionDays] = useState("");
  const [windowDays, setWindowDays] = useState("7");
  const [offsetsText, setOffsetsText] = useState("7, 1");
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [recipientsText, setRecipientsText] = useState("");
  const [slackEnabled, setSlackEnabled] = useState(false);
  const [slackUrl, setSlackUrl] = useState("");
  const [events, setEvents] = useState<Record<string, boolean>>({});
  const [ruleName, setRuleName] = useState("");
  const [ruleThreshold, setRuleThreshold] = useState("5");
  const [ruleWindow, setRuleWindow] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api<MonitoringState>("/api/settings/monitoring");
      setData(res);
      setRetentionDays(res.retention.retentionDays ? String(res.retention.retentionDays) : "");
      setWindowDays(String(res.retention.expiringWindowDays));
      setOffsetsText((res.retention.reminderOffsetsDays ?? [7, 1]).join(", "));
      setEmailEnabled(res.notifications.emailEnabled);
      setRecipientsText((res.notifications.emailRecipients ?? []).join(", "));
      setSlackEnabled(res.notifications.slackEnabled);
      setSlackUrl(res.notifications.slackWebhookUrl ?? "");
      setEvents(res.notifications.events ?? {});
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const parsedOffsets = offsetsText
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      const parsedRecipients = recipientsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      await api("/api/settings/monitoring", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          retention: {
            retentionDays: retentionDays.trim() ? Number(retentionDays.trim()) : null,
            expiringWindowDays: Number(windowDays) || 7,
            reminderOffsetsDays: parsedOffsets,
          },
          notifications: {
            emailEnabled,
            emailRecipients: parsedRecipients,
            slackEnabled,
            slackWebhookUrl: slackUrl.trim() || null,
            events,
          },
        }),
      });
      setNotice("Retention and notification settings saved.");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addRule(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/alert-rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: ruleName.trim(),
          threshold: Number(ruleThreshold),
          windowMinutes: Number(ruleWindow),
        }),
      });
      setRuleName("");
      setNotice("Alert rule created.");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteRule(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/alert-rules/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runJobsNow() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{
        expiry: { updated: number; expired: number };
        reminders: { sent: number };
        integrity: { checked: number; alertsCreated: number };
      }>("/api/cron/jobs", { method: "POST" });
      setNotice(
        `Jobs finished: ${res.expiry.updated} status update(s), ${res.reminders.sent} reminder(s), ${res.integrity.checked} doc(s) verified (${res.integrity.alertsCreated} tamper alert(s)).`
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Lifecycle, Alerts &amp; Notifications</h1>
            <p className="text-sm text-slate-500">Configure document retention, email/Slack alerts, and integrity sweep rules.</p>
          </div>
          {isAdmin && (
            <button
              type="button"
              disabled={busy}
              onClick={runJobsNow}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              Run Scheduled Sweep Now
            </button>
          )}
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

        {authLoading ? (
          <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner className="w-4 h-4" /> Loading…</p>
        ) : !isAdmin ? (
          <p className="p-4 rounded-xl bg-white border border-slate-200 text-sm text-slate-700">
            Only organization administrators can configure monitoring and alerts.
          </p>
        ) : data && (
          <>
            <form onSubmit={saveSettings} className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-5">
              <h2 className="text-base font-bold text-slate-900">Retention &amp; Notification Channels</h2>
              <div className="grid gap-4 sm:grid-cols-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Default Retention (days, blank = none)</label>
                  <input value={retentionDays} onChange={(e) => setRetentionDays(e.target.value)} className="w-full p-2 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Expiring Warning Window (days)</label>
                  <input value={windowDays} onChange={(e) => setWindowDays(e.target.value)} className="w-full p-2 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Reminder Offsets (days before expiry)</label>
                  <input value={offsetsText} onChange={(e) => setOffsetsText(e.target.value)} className="w-full p-2 rounded-lg border border-slate-300" />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 text-xs pt-2 border-t border-slate-100">
                <div className="space-y-2">
                  <label className="flex items-center gap-2 font-semibold text-slate-800">
                    <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} />
                    Enable Email Notifications (Resend / SMTP)
                  </label>
                  <input
                    value={recipientsText}
                    onChange={(e) => setRecipientsText(e.target.value)}
                    placeholder="security@company.com, ops@company.com"
                    className="w-full p-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 font-semibold text-slate-800">
                    <input type="checkbox" checked={slackEnabled} onChange={(e) => setSlackEnabled(e.target.checked)} />
                    Enable Slack Incoming Webhook
                  </label>
                  <input
                    value={slackUrl}
                    onChange={(e) => setSlackUrl(e.target.value)}
                    placeholder="https://hooks.slack.com/services/..."
                    className="w-full p-2 rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-3 text-xs pt-2 border-t border-slate-100">
                {EVENT_KEYS.map(([k, label]) => (
                  <label key={k} className="flex items-center gap-2 text-slate-700">
                    <input
                      type="checkbox"
                      checked={events[k] !== false}
                      onChange={(e) => setEvents({ ...events, [k]: e.target.checked })}
                    />
                    {label}
                  </label>
                ))}
              </div>

              <button disabled={busy} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50">
                Save settings
              </button>
            </form>

            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-4">
              <h2 className="text-base font-bold text-slate-900">Alert Rules (Failed Verifications per IP)</h2>
              <form onSubmit={addRule} className="grid gap-3 sm:grid-cols-4 items-end text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rule Name</label>
                  <input required value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Brute-force probe" className="w-full p-2 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Failed Threshold (&gt; N)</label>
                  <input required type="number" min={1} value={ruleThreshold} onChange={(e) => setRuleThreshold(e.target.value)} className="w-full p-2 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Window (minutes)</label>
                  <input required type="number" min={1} value={ruleWindow} onChange={(e) => setRuleWindow(e.target.value)} className="w-full p-2 rounded-lg border border-slate-300" />
                </div>
                <button disabled={busy} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700">Add rule</button>
              </form>

              {data.alertRules.length > 0 && (
                <ul className="divide-y divide-slate-100 text-xs">
                  {data.alertRules.map((r) => (
                    <li key={r.id} className="py-2 flex items-center justify-between gap-2">
                      <span><strong>{r.name}</strong> — &gt; {r.threshold} failed verifications from one IP within {r.windowMinutes}m</span>
                      <button type="button" onClick={() => deleteRule(r.id)} className="text-rose-600 font-semibold hover:underline">Delete</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="grid gap-6 md:grid-cols-2">
              <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Alert Events ({data.alertEvents.length})</h2>
                {data.alertEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">No alert events triggered.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs space-y-2">
                    {data.alertEvents.map((ev) => (
                      <li key={ev.id} className="pt-2">
                        <Badge variant="amber" size="sm">{ev.type}</Badge>
                        <p className="mt-1 text-slate-800">{ev.message}</p>
                        <span className="text-[11px] text-slate-400">{new Date(ev.createdAt).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Tamper Alerts ({data.tamperAlerts.length})</h2>
                {data.tamperAlerts.length === 0 ? (
                  <p className="text-xs text-slate-500">No tamper alerts detected.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs space-y-2">
                    {data.tamperAlerts.map((ta) => (
                      <li key={ta.id} className="pt-2">
                        <Badge variant="rose" size="sm">TAMPER</Badge>{" "}
                        <Link href={`/documents/${ta.documentId}`} className="font-semibold text-indigo-600 hover:underline">
                          {ta.document?.title ?? ta.documentId}
                        </Link>
                        <p className="mt-1 text-slate-800">{ta.reason}</p>
                        <span className="text-[11px] text-slate-400">{new Date(ta.createdAt).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
