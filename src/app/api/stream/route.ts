import { handle } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import { subscribeOrgEvents } from "@/lib/events-bus";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const user = await requirePermission(req, "document:read");
  const encoder = new TextEncoder();

  let unsubscribe: (() => void) | null = null;
  let keepalive: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (eventName: string, payload: unknown) => {
        controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
      };

      send("connected", { organizationId: user.organizationId, at: new Date().toISOString() });

      unsubscribe = subscribeOrgEvents(user.organizationId, (ev) => {
        send(ev.type, ev);
      });

      keepalive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          // Stream closed
        }
      }, 25_000);
    },
    cancel() {
      if (keepalive) clearInterval(keepalive);
      if (unsubscribe) unsubscribe();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
});
