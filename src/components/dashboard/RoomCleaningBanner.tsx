"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Check } from "lucide-react";
import { playStaffAlertSound } from "@/components/dashboard/staff-alert-sound";
import { formatCountdown } from "@/lib/format";
import {
  cleaningCountdownSeconds,
  type RoomCleaningAlert,
} from "@/lib/room-cleaning-shared";

export function RoomCleaningBanner() {
  const [alerts, setAlerts] = useState<RoomCleaningAlert[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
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
    const countdown = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(refresh);
      window.clearInterval(countdown);
    };
  }, [load]);

  if (!alerts.length) return null;

  return (
    <section
      className="room-cleaning-alerts"
      aria-label="Rooms awaiting cleaning"
    >
      {alerts.map((alert) => {
        const remainingSeconds = cleaningCountdownSeconds(alert, nowMs);
        const timer = formatCountdown(Math.abs(remainingSeconds));
        const overdue = remainingSeconds <= 0;
        return (
          <article
            className={`room-cleaning-banner${alert.guestReadyAt ? " guest-ready" : ""}`}
            key={alert.id}
            role="alert"
          >
            <BellRing size={24} aria-hidden />
            <div className="room-cleaning-copy">
              <strong>
                {alert.guestReadyAt
                  ? `Guest is ready - ${alert.resourceName} needs cleaned`
                  : `${alert.resourceName} needs cleaned`}
              </strong>
              <span>
                {alert.guestReadyAt
                  ? "Guest is waiting at the karaoke kiosk"
                  : "20-minute room reset"}
                {" · "}
                <span className="room-cleaning-timer" aria-hidden="true">
                  {overdue ? `${timer} overdue` : `${timer} remaining`}
                </span>
              </span>
            </div>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={async () => {
                setBusyId(alert.id);
                try {
                  const response = await fetch(
                    `/api/room-cleaning-alerts?id=${encodeURIComponent(alert.id)}`,
                    { method: "DELETE" },
                  );
                  if (response.ok) await load();
                } catch {
                  // Keep the banner visible so staff can retry.
                } finally {
                  setBusyId(null);
                }
              }}
            >
              <Check size={17} aria-hidden />
              {busyId === alert.id ? "Saving..." : "Room cleaned"}
            </button>
          </article>
        );
      })}
    </section>
  );
}
