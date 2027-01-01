// Keep in sync with public.room_cleaning_buffer() in Supabase.
export const ROOM_CLEANING_MINUTES = 15;

export type RoomCleaningAlert = {
  id: string;
  sourceReservationId: string;
  resourceCode: string;
  resourceName: string;
  endedAt: string;
  deadlineAt: string;
  guestReadyAt: string | null;
  guestReservationId: string | null;
};

export function cleaningCountdownSeconds(
  alert: Pick<RoomCleaningAlert, "deadlineAt">,
  nowMs: number,
): number {
  return Math.ceil((new Date(alert.deadlineAt).getTime() - nowMs) / 1000);
}
