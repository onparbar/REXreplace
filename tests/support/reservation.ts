import type { Reservation } from "@/lib/types/reservation";

export function reservation(
  patch: Partial<Reservation> = {},
): Reservation {
  return {
    id: "reservation-1",
    confirmationCode: "DI-1234567",
    reservationToken: "modify-token",
    resourceCode: "DI",
    resourceName: "Disco Inferno",
    bookingType: "karaoke",
    guestName: "Test Guest",
    guestEmail: "guest@example.com",
    guestPhone: "+19375550123",
    partySize: 4,
    startsAt: "2026-08-15T22:00:00.000Z",
    endsAt: "2026-08-15T23:00:00.000Z",
    durationMinutes: 60,
    priceCents: 7900,
    paymentStatus: "paid",
    status: "confirmed",
    notes: null,
    enteredByEmployeeName: null,
    gotabReference: null,
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: null,
    vipAddon: null,
    vipBookingKind: null,
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-01T12:00:00.000Z",
    ...patch,
  };
}
