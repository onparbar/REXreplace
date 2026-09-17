"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Reservation } from "@/lib/types/reservation";

const RESERVATION_REFRESH_MS = 10_000;
const GOTAB_SYNC_MS = 60_000;

export function useReservations(dayIso: string) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [scheduleHealth, setScheduleHealth] = useState<string | null>(null);
  const [scheduleFetchedAt, setScheduleFetchedAt] = useState<string | null>(null);
  const [loadedDay, setLoadedDay] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const fetchReservations = useCallback(async (background = false, refreshSchedule = false) => {
    const version = ++requestVersion.current;
    setError(null);
    if (!background) setLoading(true);
    try {
      const res = await fetch(`/api/reservations?day=${dayIso}${refreshSchedule ? "&refreshSchedule=1" : ""}`, {
        cache: "no-store",
      });
      const body = (await res.json()) as {
        demo?: boolean;
        reservations?: Reservation[];
        error?: string;
        scheduleHealth?: string;
        scheduleFetchedAt?: string | null;
      };
      if (version !== requestVersion.current) return;
      if (!res.ok) throw new Error(body.error || "Failed to load reservations");
      setDemoMode(body.demo === true);
      setReservations(body.reservations ?? []);
      setScheduleHealth(body.scheduleHealth ?? "unavailable");
      setScheduleFetchedAt(body.scheduleFetchedAt ?? null);
      setLoadedDay(dayIso);
    } catch (e) {
      if (version !== requestVersion.current) return;
      setError(e instanceof Error ? e.message : "Failed to load");
      setScheduleHealth("unavailable");
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [dayIso]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      void fetchReservations(false, true);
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
      if (active) void fetchReservations(true, true);
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      active = false;
      requestVersion.current += 1;
      window.clearTimeout(timer);
      window.clearInterval(refreshInterval);
      window.clearInterval(syncInterval);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [fetchReservations, dayIso]);

  return {
    reservations: loadedDay === dayIso ? reservations : [],
    loading,
    error,
    demoMode,
    scheduleHealth: loadedDay === dayIso ? scheduleHealth : null,
    scheduleFetchedAt: loadedDay === dayIso ? scheduleFetchedAt : null,
    refetch: () => fetchReservations(false, true),
  };
}
