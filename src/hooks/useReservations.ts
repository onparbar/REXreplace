"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Reservation } from "@/lib/types/reservation";

export function useReservations(dayIso: string) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  const fetchReservations = useCallback(async () => {
    setError(null);
    setLoading(true);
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
      setLoading(false);
    }
  }, [dayIso]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      void fetchReservations();
      void fetch(`/api/gotab/sync?day=${dayIso}`, { method: "POST" }).then(
        () => {
          if (active) void fetchReservations();
        },
      );
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [fetchReservations, dayIso]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`reservations-realtime-${dayIso}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "reservations" },
        () => {
          fetchReservations();
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "singa_sessions" },
        () => {
          fetchReservations();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchReservations, dayIso]);

  return {
    reservations,
    loading,
    error,
    demoMode,
    refetch: fetchReservations,
  };
}
