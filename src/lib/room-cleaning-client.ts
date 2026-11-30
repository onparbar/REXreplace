import type { RoomCleaningAlert } from "@/lib/room-cleaning-shared";

export type RoomCleaningState = {
  alerts: RoomCleaningAlert[];
  busyId: string | null;
  error: string | null;
};

const REQUEST_TIMEOUT_MS = 15_000;
const SAVE_ERROR = "Could not record room cleaning. Refresh and try again.";

export function createRoomCleaningClient(
  onChange: (state: RoomCleaningState) => void,
) {
  let state: RoomCleaningState = { alerts: [], busyId: null, error: null };
  let generation = 0;
  let loading = false;

  function publish(patch: Partial<RoomCleaningState>) {
    state = { ...state, ...patch };
    onChange(state);
  }

  async function load() {
    if (loading) return;
    loading = true;
    const startedGeneration = generation;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch("/api/room-cleaning-alerts", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) return;
      const body = (await response.json()) as { alerts?: RoomCleaningAlert[] };
      // A poll started before or during a save may still contain the cleared room.
      if (startedGeneration !== generation || state.busyId) return;
      if (Array.isArray(body.alerts)) publish({ alerts: body.alerts });
    } catch {
      // Preserve the current alert until the staff connection recovers.
    } finally {
      clearTimeout(timeout);
      loading = false;
    }
  }

  async function markCleaned(alertId: string) {
    if (state.busyId !== null) return;
    const selected = state.alerts.find((alert) => alert.id === alertId);
    generation++;
    publish({ busyId: alertId, error: null });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(
        `/api/room-cleaning-alerts?id=${encodeURIComponent(alertId)}`,
        { method: "DELETE", signal: controller.signal },
      );
      if (!response.ok) {
        let message = SAVE_ERROR;
        try {
          const body: unknown = await response.json();
          if (body && typeof body === "object" && "error" in body && typeof body.error === "string" && body.error.trim()) {
            message = body.error;
          }
        } catch {
          // Gateways can return a non-JSON error page.
        }
        throw new Error(message);
      }
      publish({
        alerts: state.alerts.filter((alert) => selected
          ? alert.resourceCode !== selected.resourceCode || Date.parse(alert.endedAt) > Date.parse(selected.endedAt)
          : alert.id !== alertId),
      });
    } catch (error) {
      publish({ error: controller.signal.aborted
        ? "Room cleaning timed out. Check the connection and try again."
        : error instanceof Error ? error.message : SAVE_ERROR });
    } finally {
      clearTimeout(timeout);
      generation++;
      // Saving finishes with the write; polling must never keep every room disabled.
      publish({ busyId: null });
    }
  }

  return { load, markCleaned };
}
