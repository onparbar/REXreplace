"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import {
  filterRowsByVenueDay,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import {
  rowToReservation,
  sortReservations,
  type ReservationRow,
} from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";

export function useReservations(dayIso: string) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  const applyRows = useCallback((rows: ReservationRow[]) => {
    setReservations(sortReservations(rows.map((row) => rowToReservation(row))));
  }, []);

  const fetchReservations = useCallback(async () => {
    setError(null);
    setLoading(true);

    if (!isSupabaseConfigured()) {
      setDemoMode(true);
      try {
        const res = await fetch(`/api/reservations?day=${dayIso}`);
        const body = (await res.json()) as { reservations: Reservation[] };
        setReservations(body.reservations ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      }
      setLoading(false);
      return;
    }

    setDemoMode(false);
    const supabase = createClient();
    const { start, end } = venueDayQueryBounds(dayIso);

    const { data, error: fetchError } = await supabase
      .from("reservations")
      .select("*")
      .gte("starts_at", start)
      .lte("starts_at", end)
      .order("starts_at", { ascending: true });

    if (fetchError) {
      setError(fetchError.message);
      setLoading(false);
      return;
    }

    applyRows(filterRowsByVenueDay((data ?? []) as ReservationRow[], dayIso));
    setLoading(false);
  }, [applyRows, dayIso]);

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
