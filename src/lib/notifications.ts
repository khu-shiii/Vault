import { db } from "./db";

export type NotificationEventType =
  | "upload"
  | "signature_requested"
  | "signature_completed"
  | "failed_verification"
  | "tamper_alert"
  | "expiry";

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
}

export interface EmailProvider {
  send(msg: EmailMessage): Promise<void>;
}

export interface SlackProvider {
  send(webhookUrl: string, text: string): Promise<void>;
}

class ResendEmailProvider implements EmailProvider {
  constructor(private apiKey: string, private from: string) {}

  async send(msg: EmailMessage): Promise<void> {
    if (msg.to.length === 0) return;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: this.from, to: msg.to, subject: msg.subject, text: msg.text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Resend API error (${res.status})`);
  }
}

class WebhookSmtpEmailProvider implements EmailProvider {
  constructor(private webhookUrl: string, private from: string) {}

  async send(msg: EmailMessage): Promise<void> {
    if (msg.to.length === 0) return;
    const res = await fetch(this.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: this.from, ...msg }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`SMTP webhook error (${res.status})`);
  }
}

class DefaultSlackProvider implements SlackProvider {
  async send(webhookUrl: string, text: string): Promise<void> {
    if (!webhookUrl.startsWith("https://")) {
      throw new Error("Slack webhook URL must use https://");
    }
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Slack webhook error (${res.status})`);
  }
}

let customEmailProvider: EmailProvider | null = null;
let customSlackProvider: SlackProvider | null = null;

export function setNotificationProvidersForTest(providers: {
  email?: EmailProvider | null;
  slack?: SlackProvider | null;
}): void {
  customEmailProvider = providers.email ?? null;
  customSlackProvider = providers.slack ?? null;
}

function resolveEmailProvider(): EmailProvider | null {
  if (customEmailProvider) return customEmailProvider;
  const from = process.env.EMAIL_FROM?.trim() || "Vault <noreply@vault.local>";
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) return new ResendEmailProvider(resendKey, from);
  const smtpWebhook = process.env.SMTP_WEBHOOK_URL?.trim();
  if (smtpWebhook) return new WebhookSmtpEmailProvider(smtpWebhook, from);
  return null;
}

function resolveSlackProvider(): SlackProvider {
  return customSlackProvider ?? new DefaultSlackProvider();
}

export async function notifyOrganization(
  organizationId: string,
  eventType: NotificationEventType,
  payload: { subject: string; text: string; extraRecipients?: string[] }
): Promise<{ emailSent: boolean; slackSent: boolean }> {
  const setting = await db.notificationSetting.findUnique({ where: { organizationId } });
  const eventsMap =
    setting?.events && typeof setting.events === "object" && !Array.isArray(setting.events)
      ? (setting.events as Record<string, unknown>)
      : {};

  if (setting && eventsMap[eventType] === false) {
    return { emailSent: false, slackSent: false };
  }

  let emailSent = false;
  let slackSent = false;

  const recipients = new Set<string>(payload.extraRecipients ?? []);
  if (setting?.emailEnabled && Array.isArray(setting.emailRecipients)) {
    for (const r of setting.emailRecipients) {
      if (typeof r === "string" && r.trim()) recipients.add(r.trim());
    }
  }

  const emailProvider = resolveEmailProvider();
  if (emailProvider && (setting?.emailEnabled || (payload.extraRecipients?.length ?? 0) > 0) && recipients.size > 0) {
    try {
      await emailProvider.send({
        to: [...recipients],
        subject: payload.subject,
        text: payload.text,
      });
      emailSent = true;
    } catch (err) {
      console.error("Email notification failed:", err);
    }
  }

  if (setting?.slackEnabled && setting.slackWebhookUrl) {
    try {
      await resolveSlackProvider().send(setting.slackWebhookUrl, `*${payload.subject}*\n${payload.text}`);
      slackSent = true;
    } catch (err) {
      console.error("Slack notification failed:", err);
    }
  }

  return { emailSent, slackSent };
}
