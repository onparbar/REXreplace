import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { isSingaConfigured } from "./config";
import { checkInWithSinga } from "./session";

export type ProvisionSingaResult = {
  session: SingaSession;
  configured: boolean;
};

/** Start the reservation's mapped Singa room and attach the timer session. */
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

  const { session } = await checkInWithSinga(
    reservation,
    !isSupabaseConfigured(),
    reservation.durationMinutes,
    { includeEarlyStartMinutes: true },
  );
  return { session, configured: true };
}
