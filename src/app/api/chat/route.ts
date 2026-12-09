import { ApiError, handle, readJson } from "@/lib/api";
import { can } from "@/lib/auth/permissions";
import { requireAuth } from "@/lib/auth/session";
import { MAX_CHAT_MESSAGES, MAX_MESSAGE_CHARS, runChatTurn, type ChatMessage } from "@/lib/chat";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

function parseMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CHAT_MESSAGES) {
    throw new ApiError(400, "BAD_REQUEST", `messages must be an array of 1 to ${MAX_CHAT_MESSAGES} items`);
  }
  const out: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") throw new ApiError(400, "BAD_REQUEST", "Invalid message");
    const r = item as Record<string, unknown>;
    if (r.role !== "user" && r.role !== "assistant") {
      throw new ApiError(400, "BAD_REQUEST", "Message role must be user or assistant");
    }
    const content = typeof r.content === "string" ? r.content.trim() : "";
    if (!content || content.length > MAX_MESSAGE_CHARS) {
      throw new ApiError(400, "BAD_REQUEST", `Message content must be 1 to ${MAX_MESSAGE_CHARS} characters`);
    }
    out.push({ role: r.role, content });
  }
  if (out[out.length - 1].role !== "user") {
    throw new ApiError(400, "BAD_REQUEST", "Last message must come from user");
  }
  return out;
}

export const POST = handle(async (req) => {
  const user = await requireAuth(req);
  if (!can(user.permissions ?? user.role, "document:read")) {
    throw new ApiError(403, "FORBIDDEN", "Insufficient permissions");
  }

  const perMin = Math.max(1, Number(process.env.CHAT_RATE_LIMIT) || 20);
  await rateLimit(`chat:${user.userId}`, perMin, 60_000);

  const body = await readJson(req);
  const messages = parseMessages(body.messages);
  const result = await runChatTurn(messages, { user });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const emit = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      emit("meta", { provider: result.provider, toolsUsed: result.toolsUsed, citations: result.citations });

      const chunks = result.reply.match(/.{1,48}(\s|$)|\S+/g) ?? [result.reply];
      for (const delta of chunks) {
        emit("delta", { text: delta });
      }
      emit("done", { ok: true });
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
});
