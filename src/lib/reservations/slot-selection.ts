export function selectedBookingSlotIndex(
  slots: Array<{ startsAt: string; available: boolean }>,
  selectedStartsAt: string | null,
  autoSelect: boolean,
): number {
  const currentIndex = slots.findIndex(
    (slot) => slot.available && slot.startsAt === selectedStartsAt,
  );
  if (currentIndex >= 0) return currentIndex;
  return autoSelect ? slots.findIndex((slot) => slot.available) : -1;
}
