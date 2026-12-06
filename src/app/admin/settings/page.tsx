"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useAuth } from "@/context/AuthContext";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { AlertCircleIcon, CheckIcon, Spinner } from "@/components/Icons";

interface OrgSettings {
  id: string;
  name: string;
  retentionDays: number | null;
  expiringWindowDays: number;
  reminderOffsetsDays: number[];
  allowedMimeTypes: string[];
  maxFileSizeBytes: number | null;
  ipAllowlist: string[];
  defaultPublicBadge: boolean;
  plan: string;
  monthlyUploadLimit: number;
  monthlyVerifyLimit: number;
  monthlyBytesLimit: string;
  globalMaxUploadBytes: number;
  notificationSetting: {
    emailEnabled: boolean;
    emailRecipients: string[];
    slackEnabled: boolean;
    slackWebhookUrl: string | null;
    events: Record<string, boolean>;
  } | null;
}

const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

export default function OrgSettingsPage() {
  const { user, loading: authLoading } = useAuth();
  const isAdmin = user?.role === "ADMIN" || user?.permissions?.includes("org:manage");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [name, setName] = useState("");
  const [allowedMimeTypes, setAllowedMimeTypes] = useState("");
  const [maxFileSizeMb, setMaxFileSizeMb] = useState("");
  const [retentionDays, setRetentionDays] = useState("");
  const [expiringWindowDays, setExpiringWindowDays] = useState("7");
  const [reminderOffsets, setReminderOffsets] = useState("7, 1");
  const [ipAllowlist, setIpAllowlist] = useState("");
  const [defaultPublicBadge, setDefaultPublicBadge] = useState(false);

  const [emailEnabled, setEmailEnabled] = useState(false);
  const [emailRecipients, setEmailRecipients] = useState("");
  const [slackEnabled, setSlackEnabled] = useState(false);
  const [slackWebhookUrl, setSlackWebhookUrl] = useState("");
  const [events, setEvents] = useState<Record<string, boolean>>({
    upload: true,
    signature_requested: true,
    signature_completed: true,
    failed_verification: true,
    tamper_alert: true,
    expiry: true,
  });

  const load = useCallback(async () => {
    try {
      setError("");
      const data = await api<{ settings: OrgSettings }>("/api/settings/org");
      const s = data.settings;
      setName(s.name);
      setAllowedMimeTypes((s.allowedMimeTypes ?? []).join(", "));
      setMaxFileSizeMb(s.maxFileSizeBytes ? String(Math.round((s.maxFileSizeBytes / (1024 * 1024)) * 100) / 100) : "");
      setRetentionDays(s.retentionDays ? String(s.retentionDays) : "");
      setExpiringWindowDays(String(s.expiringWindowDays ?? 7));
      setReminderOffsets((s.reminderOffsetsDays ?? [7, 1]).join(", "));
      setIpAllowlist((s.ipAllowlist ?? []).join("\n"));
      setDefaultPublicBadge(Boolean(s.defaultPublicBadge));

      if (s.notificationSetting) {
        setEmailEnabled(s.notificationSetting.emailEnabled);
        setEmailRecipients((s.notificationSetting.emailRecipients ?? []).join(", "));
        setSlackEnabled(s.notificationSetting.slackEnabled);
        setSlackWebhookUrl(s.notificationSetting.slackWebhookUrl ?? "");
        if (s.notificationSetting.events) setEvents(s.notificationSetting.events);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) load();
    else if (!authLoading) setLoading(false);
  }, [isAdmin, authLoading, load]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const mimes = allowedMimeTypes.split(",").map((s) => s.trim()).filter(Boolean);
      const ips = ipAllowlist.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      const offsets = reminderOffsets
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0);

      const maxBytes = maxFileSizeMb.trim() ? Math.round(Number(maxFileSizeMb.trim()) * 1024 * 1024) : null;
      const retDays = retentionDays.trim() ? Number(retentionDays.trim()) : null;

      await api("/api/settings/org", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          allowedMimeTypes: mimes,
          maxFileSizeBytes: maxBytes,
          retentionDays: retDays,
          expiringWindowDays: Number(expiringWindowDays) || 7,
          reminderOffsetsDays: offsets,
          ipAllowlist: ips,
          defaultPublicBadge,
          notificationSetting: {
            emailEnabled,
            emailRecipients: emailRecipients.split(",").map((s) => s.trim()).filter(Boolean),
            slackEnabled,
            slackWebhookUrl: slackWebhookUrl.trim() || null,
            events,
          },
        }),
      });
      setNotice("Organization settings saved.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar />
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Organization Settings &amp; Compliance</h1>
          <p className="text-sm text-slate-600 mt-1">
            Configure upload policies, retention defaults, IP allowlist, notifications, and compliance exports.
          </p>
        </div>

        {error && (
          <p role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
            <AlertCircleIcon className="w-4 h-4 mt-0.5 shrink-0" /> {error}
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-start gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
            <CheckIcon className="w-4 h-4 mt-0.5 shrink-0" /> {notice}
          </p>
        )}

        {loading || authLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500"><Spinner className="w-4 h-4" /> Loading settings…</div>
        ) : !isAdmin ? (
          <p role="alert" className="p-4 rounded-lg bg-white border border-slate-200 text-slate-700">
            Only organization administrators can view or modify settings.
          </p>
        ) : (
          <>
            <form onSubmit={onSave} className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <h2 className="text-base font-bold text-slate-900">General &amp; Upload Policy</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="org-name" className="block text-sm font-medium text-slate-700 mb-1">Organization name</label>
                    <input id="org-name" required value={name} onChange={(e) => setName(e.target.value)} className={field} />
                  </div>
                  <div>
                    <label htmlFor="max-mb" className="block text-sm font-medium text-slate-700 mb-1">Max file size (MB, blank = server default)</label>
                    <input id="max-mb" type="number" step="0.1" min="0.1" value={maxFileSizeMb} onChange={(e) => setMaxFileSizeMb(e.target.value)} className={field} />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="mimes" className="block text-sm font-medium text-slate-700 mb-1">Allowed MIME types (comma-separated, blank = all)</label>
                    <input id="mimes" placeholder="application/pdf, text/plain, image/png" value={allowedMimeTypes} onChange={(e) => setAllowedMimeTypes(e.target.value)} className={field} />
                  </div>
                  <label className="sm:col-span-2 inline-flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={defaultPublicBadge} onChange={(e) => setDefaultPublicBadge(e.target.checked)} />
                    Enable public verification badge by default on newly uploaded documents
                  </label>
                </div>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <h2 className="text-base font-bold text-slate-900">Retention &amp; Lifecycle Defaults</h2>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="ret-days" className="block text-sm font-medium text-slate-700 mb-1">Default retention (days)</label>
                    <input id="ret-days" type="number" min="1" max="3650" placeholder="No expiry" value={retentionDays} onChange={(e) => setRetentionDays(e.target.value)} className={field} />
                  </div>
                  <div>
                    <label htmlFor="exp-win" className="block text-sm font-medium text-slate-700 mb-1">Expiring window (days)</label>
                    <input id="exp-win" type="number" min="1" max="365" value={expiringWindowDays} onChange={(e) => setExpiringWindowDays(e.target.value)} className={field} />
                  </div>
                  <div>
                    <label htmlFor="rem-off" className="block text-sm font-medium text-slate-700 mb-1">Reminder offsets (days)</label>
                    <input id="rem-off" value={reminderOffsets} onChange={(e) => setReminderOffsets(e.target.value)} className={field} />
                  </div>
                </div>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <h2 className="text-base font-bold text-slate-900">Security &amp; IP Allowlist</h2>
                <div>
                  <label htmlFor="ip-allow" className="block text-sm font-medium text-slate-700 mb-1">IP allowlist (one IP or CIDR per line, blank = allow all)</label>
                  <textarea id="ip-allow" rows={3} placeholder="127.0.0.1&#10;10.0.0.0/8" value={ipAllowlist} onChange={(e) => setIpAllowlist(e.target.value)} className={field} />
                </div>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <h2 className="text-base font-bold text-slate-900">Notification Preferences</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
                      <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} />
                      Enable email notifications
                    </label>
                    <input placeholder="security@acme.com, ops@acme.com" value={emailRecipients} onChange={(e) => setEmailRecipients(e.target.value)} className={field} />
                  </div>
                  <div className="space-y-2">
                    <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
                      <input type="checkbox" checked={slackEnabled} onChange={(e) => setSlackEnabled(e.target.checked)} />
                      Enable Slack webhook notifications
                    </label>
                    <input placeholder="https://hooks.slack.com/services/..." value={slackWebhookUrl} onChange={(e) => setSlackWebhookUrl(e.target.value)} className={field} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-3">
                  {Object.keys(events).map((k) => (
                    <label key={k} className="inline-flex items-center gap-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1">
                      <input type="checkbox" checked={Boolean(events[k])} onChange={(e) => setEvents({ ...events, [k]: e.target.checked })} />
                      {k}
                    </label>
                  ))}
                </div>
              </section>

              <button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
                {saving && <Spinner className="w-4 h-4" />} Save settings
              </button>
            </form>

            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-3">
              <h2 className="text-base font-bold text-slate-900">Compliance Export</h2>
              <p className="text-xs text-slate-600">
                Download your organization&apos;s documents, hash-chained audit entries, signatures, and security events as CSV or an Ed25519-signed JSON bundle.
              </p>
              <div className="flex flex-wrap gap-3">
                <a href="/api/compliance/export?format=csv" className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  Download CSV
                </a>
                <a href="/api/compliance/export?format=bundle" className="inline-flex items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
                  Download Signed Bundle (JSON)
                </a>
              </div>
              <p className="text-xs text-slate-500">
                Verify offline: <code className="rounded bg-slate-100 px-1.5 py-0.5">node scripts/verify-compliance-bundle.mjs vault-compliance-bundle.json</code>
              </p>
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
