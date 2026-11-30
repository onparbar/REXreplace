import type { KioskReservationMatch } from "./checkin-shared";

export type KioskLookup = { contact: string; matches: KioskReservationMatch[] };

export function createKioskStatusClient(
  contact: string,
  onLookup: (lookup: KioskLookup) => void,
  onError: (message: string | null) => void,
) {
  let active = true;
  let pending: AbortController | null = null;

  async function refresh() {
    if (!active || pending) return;
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch("/api/checkin", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lookup", contact }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Status unavailable");
      const body = await response.json() as Partial<KioskLookup>;
      if (!Array.isArray(body.matches)) throw new Error("Invalid room status");
      if (!active || controller.signal.aborted) return;
      onLookup({ contact: body.contact ?? contact, matches: body.matches });
      onError(null);
    } catch {
      if (active) onError("Room status could not refresh. Check again or ask staff for help.");
    } finally {
      clearTimeout(timeout);
      if (pending === controller) pending = null;
    }
  }

  function dispose() {
    active = false;
    pending?.abort();
  }

  return { refresh, dispose };
}
