"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Check } from "lucide-react";
import type { KaraokeHelpAlert } from "@/lib/help-alerts";

function playHelpDing() {
  const AudioContextClass =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextClass) return;

  const context = new AudioContextClass();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(880, context.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(
    660,
    context.currentTime + 0.32,
  );
  gain.gain.setValueAtTime(0.0001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.22, context.currentTime + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.38);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.4);
  oscillator.addEventListener("ended", () => void context.close(), {
    once: true,
  });
  void context.resume().catch(() => context.close());
}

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
    if (hasNewAlert) playHelpDing();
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
