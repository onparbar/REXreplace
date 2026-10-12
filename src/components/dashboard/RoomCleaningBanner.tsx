"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playStaffAlertSound } from "@/components/dashboard/staff-alert-sound";
import type { RoomCleaningAlert } from "@/lib/room-cleaning-shared";

export function useRoomCleaningAlerts() {
  const [alerts, setAlerts] = useState<RoomCleaningAlert[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seenAlertStates = useRef(new Map<string, string | null>());

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/room-cleaning-alerts", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const body = (await response.json()) as {
        alerts?: RoomCleaningAlert[];
      };
      const nextAlerts = body.alerts ?? [];
      let sound: "cleaning" | "guest_ready" | null = null;
      for (const alert of nextAlerts) {
        const wasSeen = seenAlertStates.current.has(alert.id);
        const previousGuestReadyAt = seenAlertStates.current.get(alert.id);
        if (!wasSeen) {
          sound = alert.guestReadyAt ? "guest_ready" : sound ?? "cleaning";
        } else if (!previousGuestReadyAt && alert.guestReadyAt) {
          sound = "guest_ready";
        }
      }
      seenAlertStates.current = new Map(
        nextAlerts.map((alert) => [alert.id, alert.guestReadyAt]),
      );
      if (sound) playStaffAlertSound(sound);
      setAlerts(nextAlerts);
    } catch {
      // Preserve the current alert until the staff connection recovers.
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const refresh = window.setInterval(() => void load(), 4_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(refresh);
    };
  }, [load]);

  const markCleaned = useCallback(
    async (alertId: string) => {
      setBusyId(alertId);
      setError(null);
      try {
        const response = await fetch(
          `/api/room-cleaning-alerts?id=${encodeURIComponent(alertId)}`,
          { method: "DELETE" },
        );
        if (!response.ok) throw new Error("Could not record room cleaning. Refresh and try again.");
        await load();
      } catch {
        setError("Could not record room cleaning. Refresh and try again.");
        // Keep the calendar row locked so staff can safely retry.
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  return { alerts, busyId, markCleaned, error };
}
