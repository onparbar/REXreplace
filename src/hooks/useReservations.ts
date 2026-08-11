"use client";

import { useCallback, useEffect, useState } from "react";
import type { Reservation } from "@/lib/types/reservation";

const RESERVATION_REFRESH_MS = 10_000;
const GOTAB_SYNC_MS = 60_000;

export function useReservations(dayIso: string) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  const fetchReservations = useCallback(async (background = false) => {
    setError(null);
    if (!background) setLoading(true);
    try {
      const res = await fetch(`/api/reservations?day=${dayIso}`, {
        cache: "no-store",
      });
      const body = (await res.json()) as {
        demo?: boolean;
        reservations?: Reservation[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Failed to load reservations");
      setDemoMode(body.demo === true);
      setReservations(body.reservations ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      if (!background) setLoading(false);
    }
  }, [dayIso]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      void fetchReservations(false);
      void fetch(`/api/gotab/sync?day=${dayIso}`, { method: "POST" }).then(
        () => {
          if (active) void fetchReservations(true);
        },
      );
    }, 0);
    const refreshInterval = window.setInterval(() => {
      if (active && document.visibilityState === "visible") {
        void fetchReservations(true);
      }
    }, RESERVATION_REFRESH_MS);
    const syncInterval = window.setInterval(() => {
      if (active && document.visibilityState === "visible") {
        void fetch(`/api/gotab/sync?day=${dayIso}`, { method: "POST" }).then(
          () => {
            if (active) void fetchReservations(true);
          },
        );
      }
    }, GOTAB_SYNC_MS);
    const refreshOnFocus = () => {
      if (active) void fetchReservations(true);
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearInterval(refreshInterval);
      window.clearInterval(syncInterval);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [fetchReservations, dayIso]);

  return {
    reservations,
    loading,
    error,
    demoMode,
    refetch: () => fetchReservations(false),
  };
}
