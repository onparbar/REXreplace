"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Check } from "lucide-react";
import type { KaraokeHelpAlert } from "@/lib/help-alerts";
import { playStaffAlertSound } from "@/components/dashboard/staff-alert-sound";

export function KaraokeHelpBanner() {
  const [alerts, setAlerts] = useState<KaraokeHelpAlert[]>([]);
  const [busy, setBusy] = useState(false);
  const seenAlertIds = useRef(new Set<string>());

  const load = useCallback(async () => {
    const response = await fetch("/api/help-alerts", { cache: "no-store" });
    if (!response.ok) return;
    const body = (await response.json()) as { alerts?: KaraokeHelpAlert[] };
    const nextAlerts = body.alerts ?? [];
    const hasNewAlert = nextAlerts.some(
      (alert) => !seenAlertIds.current.has(alert.id),
    );
    for (const alert of nextAlerts) seenAlertIds.current.add(alert.id);
    if (hasNewAlert) playStaffAlertSound("help");
    setAlerts(nextAlerts);
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 4_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  if (!alerts.length) return null;
  const first = alerts[0];

  return (
    <section className="karaoke-help-banner" role="alert">
      <BellRing size={22} aria-hidden />
      <div>
        <strong>Guest needs help in karaoke</strong>
        <span>
          {first.source} · {new Date(first.requestedAt).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })}
          {alerts.length > 1 ? ` · ${alerts.length} requests waiting` : ""}
        </span>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await fetch(`/api/help-alerts?id=${encodeURIComponent(first.id)}`, {
            method: "DELETE",
          });
          setBusy(false);
          await load();
        }}
      >
        <Check size={16} /> Mark handled
      </button>
    </section>
  );
}
