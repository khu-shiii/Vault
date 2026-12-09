"use client";

import Link from "next/link";
import { FormEvent, Fragment, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { refreshSession } from "@/lib/client";
import { AlertCircleIcon, ShieldIcon, Spinner, XIcon } from "./Icons";

interface UiMessage {
  role: "user" | "assistant";
  content: string;
  provider?: "gemini" | "mock";
  citations?: { documentId: string; title?: string }[];
}

const SUGGESTIONS = [
  "List my recent documents",
  "Show verification stats for 30d",
  "Any pending signing requests?",
  "How do Merkle trees work in Vault?",
];

function renderWithDocLinks(text: string) {
  const re = /\[([^\]]+)\]\((\/documents\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\)/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(<Fragment key={k++}>{text.slice(last, m.index)}</Fragment>);
    parts.push(
      <Link key={k++} href={m[2]} className="font-semibold text-indigo-600 underline underline-offset-2 hover:text-indigo-500">
        {m[1]}
      </Link>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(<Fragment key={k++}>{text.slice(last)}</Fragment>);
  return parts;
}

export function ChatDrawer() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  if (!user) return null;

  async function sendText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    const nextHistory: UiMessage[] = [...messages, { role: "user" as const, content: trimmed }].slice(-20);
    setMessages([...nextHistory, { role: "assistant", content: "" }]);
    setInput("");
    setError("");
    setBusy(true);

    try {
      const payload = JSON.stringify({
        messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
      });
      const call = () =>
        fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
        });

      let res = await call();
      if (res.status === 401 && (await refreshSession())) res = await call();

      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error?.message ?? `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sep: number;
        while ((sep = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);

          let eventName = "message";
          let dataRaw = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          const data = JSON.parse(dataRaw);

          if (eventName === "meta") {
            setMessages((prev) => {
              const copy = [...prev];
              const lastIdx = copy.length - 1;
              if (lastIdx >= 0) copy[lastIdx] = { ...copy[lastIdx], provider: data.provider, citations: data.citations };
              return copy;
            });
          } else if (eventName === "delta") {
            setMessages((prev) => {
              const copy = [...prev];
              const lastIdx = copy.length - 1;
              if (lastIdx >= 0) copy[lastIdx] = { ...copy[lastIdx], content: copy[lastIdx].content + (data.text ?? "") };
              return copy;
            });
          }
        }
        endRef.current?.scrollIntoView({ behavior: "smooth" });
      }
    } catch (err) {
      setError((err as Error).message);
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void sendText(input);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Vault Assistant"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg transition hover:bg-indigo-500"
      >
        <ShieldIcon className="h-4 w-4" />
        Ask Vault
      </button>

      {open && (
        <aside
          aria-label="Vault AI Assistant"
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Vault Assistant</h2>
              <p className="text-[11px] text-slate-500">AI can make mistakes. Verify document hashes &amp; logs directly.</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Vault Assistant"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <XIcon className="h-5 w-5" />
            </button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            {messages.length === 0 && (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Ask read-only questions about your organization&apos;s documents, audit trails, signing requests, or how Vault cryptography works.
                </p>
                <div className="flex flex-wrap gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void sendText(s)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={`rounded-xl px-3.5 py-2.5 ${
                  m.role === "user" ? "ml-8 bg-indigo-600 text-white" : "mr-4 border border-slate-200 bg-slate-50 text-slate-800"
                }`}
              >
                <div className="whitespace-pre-wrap leading-relaxed">
                  {m.role === "assistant" ? renderWithDocLinks(m.content || (busy ? "…" : "")) : m.content}
                </div>
                {m.role === "assistant" && m.citations && m.citations.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-200 pt-2">
                    {m.citations.map((c) => (
                      <Link
                        key={c.documentId}
                        href={`/documents/${c.documentId}`}
                        className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-700 border border-indigo-200 hover:bg-indigo-50"
                      >
                        {c.title || c.documentId.slice(0, 8)}
                      </Link>
                    ))}
                  </div>
                )}
                {m.role === "assistant" && m.provider && (
                  <p className="mt-1 text-[10px] uppercase tracking-wider text-slate-400">
                    mode: {m.provider}
                  </p>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {error && (
            <div role="alert" className="mx-4 mb-2 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <AlertCircleIcon className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={onSubmit} className="flex gap-2 border-t border-slate-200 p-3">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy}
              maxLength={2000}
              placeholder="Ask about documents, audits, or crypto…"
              aria-label="Ask Vault Assistant"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {busy ? <Spinner className="h-4 w-4 text-white" /> : "Send"}
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
