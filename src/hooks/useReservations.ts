"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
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
    const dayStart = `${dayIso}T00:00:00.000Z`;
    const dayEnd = `${dayIso}T23:59:59.999Z`;

    const { data, error: fetchError } = await supabase
      .from("reservations")
      .select("*")
      .gte("starts_at", dayStart)
      .lte("starts_at", dayEnd)
      .order("starts_at", { ascending: true });

    if (fetchError) {
      setError(fetchError.message);
      setLoading(false);
      return;
    }

    applyRows((data ?? []) as ReservationRow[]);
    setLoading(false);
  }, [applyRows, dayIso]);

  useEffect(() => {
    fetchReservations();
    void fetch(`/api/gotab/sync?day=${dayIso}`, { method: "POST" }).then(() =>
      fetchReservations(),
    );
  }, [fetchReservations, dayIso]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    const supabase = createClient();
    const channel = supabase
      .channel("reservations-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "reservations" },
        () => {
          fetchReservations();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchReservations]);

  return {
    reservations,
    loading,
    error,
    demoMode,
    refetch: fetchReservations,
  };
}
