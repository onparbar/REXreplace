"use client";

import { useEffect } from "react";
import { adsAllowedNow, useAdsAllowed } from "./AdsConsent";
import { reportRoomBooking, roomAdsEnabled } from "@/lib/ads/room-booking";
import type { AdsWindow } from "@/lib/ads/google-tag";

export function RoomBookingConversion({ reservationId, token }: { reservationId: string; token: string }) {
  const allowed = useAdsAllowed();
  useEffect(() => {
    if (!allowed || !reservationId || !token || !roomAdsEnabled(window.location.origin)) return;
    let cancelled = false;
    let started = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    async function report(attempt = 0) {
      try {
        const response = await fetch("/api/ads/room-receipt", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: reservationId, token }), cache: "no-store", signal: controller.signal,
        });
        const body = await response.json() as { receipt?: unknown; retryable?: boolean };
        if (cancelled) return;
        if (response.ok && body.receipt) {
          reportRoomBooking(body.receipt, adsAllowedNow(), (window as AdsWindow).gtag);
          return;
        }
        if (!body.retryable) return;
      } catch { if (cancelled) return; }
      if (attempt < 3) timer = setTimeout(() => void report(attempt + 1), 2_000 * (attempt + 1));
    }
    function start() {
      if (started || !(window as AdsWindow).onparRoomAdsConfigured) return;
      started = true;
      void report();
    }
    window.addEventListener("onpar:ads-ready", start);
    start();
    return () => { cancelled = true; controller.abort(); clearTimeout(timer); window.removeEventListener("onpar:ads-ready", start); };
  }, [allowed, reservationId, token]);
  return null;
}
