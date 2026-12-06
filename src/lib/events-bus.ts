export type OrgStreamEventType = "verification" | "alert" | "tamper" | "document";

export interface OrgStreamEvent {
  type: OrgStreamEventType;
  at: string;
  data: Record<string, unknown>;
}

type Listener = (event: OrgStreamEvent) => void;

const listeners = new Map<string, Set<Listener>>();

export function emitOrgEvent(organizationId: string, type: OrgStreamEventType, data: Record<string, unknown>): void {
  const set = listeners.get(organizationId);
  if (!set || set.size === 0) return;
  const event: OrgStreamEvent = { type, at: new Date().toISOString(), data };
  for (const fn of set) {
    try {
      fn(event);
    } catch {
      // Ignore individual broken stream listeners
    }
  }
}

export function subscribeOrgEvents(organizationId: string, fn: Listener): () => void {
  let set = listeners.get(organizationId);
  if (!set) {
    set = new Set();
    listeners.set(organizationId, set);
  }
  set.add(fn);
  return () => {
    const cur = listeners.get(organizationId);
    if (!cur) return;
    cur.delete(fn);
    if (cur.size === 0) listeners.delete(organizationId);
  };
}
