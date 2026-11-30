"use client";

import { useEffect, useRef, useState } from "react";
import { playStaffAlertSound } from "@/components/dashboard/staff-alert-sound";
import { createRoomCleaningClient, type RoomCleaningState } from "@/lib/room-cleaning-client";

export function useRoomCleaningAlerts() {
  const [state, setState] = useState<RoomCleaningState>({ alerts: [], busyId: null, error: null });
  const [client] = useState(() => createRoomCleaningClient(setState));
  const seenAlertStates = useRef(new Map<string, string | null>());

  useEffect(() => {
    let sound: "cleaning" | "guest_ready" | null = null;
    for (const alert of state.alerts) {
      const wasSeen = seenAlertStates.current.has(alert.id);
      const previousGuestReadyAt = seenAlertStates.current.get(alert.id);
      if (!wasSeen) {
        sound = alert.guestReadyAt ? "guest_ready" : sound ?? "cleaning";
      } else if (!previousGuestReadyAt && alert.guestReadyAt) {
        sound = "guest_ready";
      }
    }
    seenAlertStates.current = new Map(
      state.alerts.map((alert) => [alert.id, alert.guestReadyAt]),
    );
    if (sound) playStaffAlertSound(sound);
  }, [state.alerts]);

  useEffect(() => {
    const initial = window.setTimeout(() => void client.load(), 0);
    const refresh = window.setInterval(() => void client.load(), 4_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(refresh);
    };
  }, [client]);

  return { ...state, markCleaned: client.markCleaned };
}
