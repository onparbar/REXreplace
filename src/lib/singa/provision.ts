import { addMinutes } from "date-fns";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { demoActivateSinga } from "@/lib/reservations/demo-store";
import { rowToSinga, type SingaRow } from "@/lib/reservations/map";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { createClient } from "@supabase/supabase-js";
import { createSingaCodes } from "./client";
import { isSingaConfigured } from "./config";

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

export type ProvisionSingaResult = {
  session: SingaSession;
  configured: boolean;
};

/** Generate a real Singa code and attach it to the reservation. */
export async function provisionSingaForReservation(
  reservation: Reservation,
): Promise<ProvisionSingaResult | null> {
  if (reservation.bookingType !== "karaoke") return null;

  if (!isSingaConfigured()) {
    console.warn(
      "[singa] SINGA_USERNAME / SINGA_PASSWORD not set — skipping code generation",
    );
    return null;
  }

  const records = await createSingaCodes(reservation.durationMinutes, 1);
  const code = records[0].code.toUpperCase();
  const now = new Date();
  const expiresAt = addMinutes(now, reservation.durationMinutes).toISOString();

  if (!isSupabaseConfigured()) {
    const session = demoActivateSinga(
      reservation.id,
      reservation.durationMinutes,
      code,
    );
    return { session, configured: true };
  }

  const supabase = adminClient();
  const { data, error } = await supabase
    .from("singa_sessions")
    .insert({
      reservation_id: reservation.id,
      session_code: code,
      duration_minutes: reservation.durationMinutes,
      expires_at: expiresAt,
    })
    .select("*")
    .single();

  if (error) {
    throw new Error(`Failed to save Singa session: ${error.message}`);
  }

  return {
    session: rowToSinga(data as SingaRow),
    configured: true,
  };
}
