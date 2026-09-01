import { parseISO } from "date-fns";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  demoGetReservation,
  demoListAllReservations,
  demoListSinga,
} from "@/lib/reservations/demo-store";
import {
  singaEarliestCheckInAt,
  singaDurationFromReservation,
  singaRemainingMinutes,
} from "@/lib/reservations/codes";
import {
  rowToReservation,
  rowToSinga,
  type ReservationRow,
  type SingaRow,
} from "@/lib/reservations/map";
import {
  checkInWithSinga,
  isStaffControlledSingaSession,
} from "@/lib/singa/session";
import { isSessionLive } from "@/lib/singa/session-utils";
import type {
  PaymentStatus,
  Reservation,
  ReservationStatus,
} from "@/lib/types/reservation";
import { normalizePhone, phonesMatch } from "@/lib/phone";
import {
  activeCleaningAlertForReservation,
  cleaningAlertAppliesToReservation,
  latestCleaningAlertsByRoom,
  listRoomCleaningAlerts,
  type RoomCleaningAlert,
} from "@/lib/room-cleaning";
import { formatVenueTime } from "@/lib/venue-time";

const LOOKUP_PAST_MINUTES = 15;
const LOOKUP_FUTURE_DAYS = 7;

export type KioskReservationMatch = {
  id: string;
  resourceCode: string;
  resourceName: string;
  guestName: string;
  startsAt: string;
  endsAt: string;
  status: ReservationStatus;
  paymentStatus: PaymentStatus;
  durationMinutes: number;
  remainingMinutes: number;
  canCheckIn: boolean;
  reason: string;
  needsCleaning: boolean;
  cleaningDeadlineAt: string | null;
};

export type GuestLookupResult = {
  contact: string;
  matches: KioskReservationMatch[];
  demo: boolean;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function matchesCheckInCode(
  reservation: Reservation,
  input: string,
): boolean {
  const clean = input.replace(/\s/g, "").toUpperCase();
  const code = reservation.confirmationCode.toUpperCase();
  if (clean === code) return true;

  const numeric = code.split("-")[1];
  if (!numeric) return false;
  if (clean === numeric) return true;
  return false;
}

export function matchesCheckInEmail(
  reservation: Reservation,
  input: string,
): boolean {
  if (!reservation.guestEmail) return false;
  return normalizeEmail(reservation.guestEmail) === normalizeEmail(input);
}

export function matchesCheckInPhone(
  reservation: Reservation,
  input: string,
): boolean {
  if (!reservation.guestPhone) return false;
  return phonesMatch(reservation.guestPhone, input);
}

async function listAllReservations(): Promise<Reservation[]> {
  if (!isSupabaseConfigured()) {
    return demoListAllReservations();
  }
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .in("status", ["confirmed", "checked_in", "pending_payment"])
    .order("starts_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => rowToReservation(row as ReservationRow));
}

function isInKioskLookupWindow(
  reservation: Reservation,
  now = new Date(),
): boolean {
  const starts = parseISO(reservation.startsAt).getTime();
  const ends = parseISO(reservation.endsAt).getTime();
  const earliest = now.getTime() - LOOKUP_PAST_MINUTES * 60_000;
  const latest = now.getTime() + LOOKUP_FUTURE_DAYS * 24 * 60 * 60_000;
  return starts <= latest && ends >= earliest;
}

function kioskCheckInState(
  reservation: Reservation,
  cleaningAlert: RoomCleaningAlert | undefined,
  now = new Date(),
): Pick<KioskReservationMatch, "canCheckIn" | "reason" | "remainingMinutes"> {
  if (reservation.bookingType !== "karaoke") {
    return {
      canCheckIn: false,
      reason: "VIP bookings check in with staff",
      remainingMinutes: 0,
    };
  }

  const remainingMinutes = singaDurationFromReservation(
    reservation.startsAt,
    reservation.endsAt,
    now,
  );

  if (remainingMinutes < 5) {
    return {
      canCheckIn: false,
      reason: "Booking window ended or has less than 5 minutes left",
      remainingMinutes,
    };
  }

  if (reservation.paymentStatus !== "paid") {
    return {
      canCheckIn: false,
      reason: "Payment is not complete yet",
      remainingMinutes,
    };
  }

  if (!["confirmed", "checked_in"].includes(reservation.status)) {
    return {
      canCheckIn: false,
      reason: "This booking is not active",
      remainingMinutes,
    };
  }

  const earliest = singaEarliestCheckInAt(reservation.startsAt);
  if (now < earliest) {
    return {
      canCheckIn: false,
      reason: `Check in from ${formatVenueTime(earliest)}`,
      remainingMinutes,
    };
  }

  if (cleaningAlertAppliesToReservation(cleaningAlert, reservation, now)) {
    return {
      canCheckIn: false,
      reason: "Room reset is not confirmed yet",
      remainingMinutes,
    };
  }

  return {
    canCheckIn: true,
    reason:
      reservation.status === "checked_in"
        ? "Room already started"
        : "Ready for you to start",
    remainingMinutes,
  };
}

function toKioskMatch(
  reservation: Reservation,
  cleaningAlert: RoomCleaningAlert | undefined,
  now = new Date(),
): KioskReservationMatch {
  const needsCleaning = cleaningAlertAppliesToReservation(
    cleaningAlert,
    reservation,
    now,
  );
  const state = kioskCheckInState(reservation, cleaningAlert, now);
  return {
    id: reservation.id,
    resourceCode: reservation.resourceCode,
    resourceName: reservation.resourceName,
    guestName: reservation.guestName,
    startsAt: reservation.startsAt,
    endsAt: reservation.endsAt,
    status: reservation.status,
    paymentStatus: reservation.paymentStatus,
    durationMinutes: reservation.durationMinutes,
    remainingMinutes: state.remainingMinutes,
    canCheckIn: state.canCheckIn,
    reason: state.reason,
    needsCleaning,
    cleaningDeadlineAt: needsCleaning
      ? cleaningAlert?.deadlineAt ?? null
      : null,
  };
}

export async function lookupGuestByContact(
  contact: string,
): Promise<GuestLookupResult> {
  const normalized = contact.trim();
  if (!normalized) throw new Error("Enter the phone number on your booking");
  try {
    normalizePhone(normalized);
  } catch {
    throw new Error("Enter a valid phone number");
  }

  const demo = !isSupabaseConfigured();
  const now = new Date();
  const reservations = await listAllReservations();
  const cleaningByRoom = latestCleaningAlertsByRoom(
    await listRoomCleaningAlerts(now),
  );
  const matches = reservations
    .filter((r) => matchesCheckInPhone(r, normalized))
    .filter((r) => isInKioskLookupWindow(r, now))
    .map((r) => toKioskMatch(r, cleaningByRoom.get(r.resourceCode), now))
    .sort((a, b) => {
      if (a.canCheckIn !== b.canCheckIn) return a.canCheckIn ? -1 : 1;
      const aPaid = a.paymentStatus === "paid";
      const bPaid = b.paymentStatus === "paid";
      if (aPaid !== bPaid) return aPaid ? -1 : 1;
      return (
        Math.abs(parseISO(a.startsAt).getTime() - now.getTime()) -
        Math.abs(parseISO(b.startsAt).getTime() - now.getTime())
      );
    })
    .slice(0, 6);

  return { contact: normalized, matches, demo };
}

export type GuestCheckInResult = {
  reservation: Reservation;
  sessionCode: string;
  remainingMinutes: number;
  demo: boolean;
  alreadyCheckedIn: boolean;
};

export async function guestCheckIn(input: {
  code: string;
  phone?: string;
}): Promise<GuestCheckInResult> {
  const code = input.code?.trim();
  if (!code) throw new Error("Enter your confirmation code");

  const demo = !isSupabaseConfigured();
  const reservations = await listAllReservations();
  const matches = reservations.filter((r) => matchesCheckInCode(r, code));

  if (input.phone?.trim()) {
    const byPhone = matches.filter(
      (r) => r.guestPhone && phonesMatch(r.guestPhone, input.phone!),
    );
    if (byPhone.length === 1) {
      return performCheckIn(byPhone[0], demo);
    }
    if (byPhone.length > 1) {
      throw new Error(
        "Multiple bookings match - use your full confirmation code",
      );
    }
  }

  if (matches.length === 0) {
    throw new Error("No booking found for that code");
  }
  if (matches.length > 1) {
    throw new Error(
      "Multiple bookings match - add the phone number on your booking",
    );
  }

  return performCheckIn(matches[0], demo);
}

export async function guestCheckInByContact(input: {
  contact: string;
  reservationId: string;
}): Promise<GuestCheckInResult> {
  const contact = input.contact.trim();
  if (!contact) throw new Error("Enter the phone number on your booking");
  if (!input.reservationId) throw new Error("Choose a booking to check in");

  const demo = !isSupabaseConfigured();
  const reservation = await getReservationById(input.reservationId, demo);
  if (
    !reservation ||
    !matchesCheckInPhone(reservation, contact)
  ) {
    throw new Error("No booking found for that phone number");
  }

  return performCheckIn(reservation, demo);
}

async function performCheckIn(
  reservation: Reservation,
  demo: boolean,
): Promise<GuestCheckInResult> {
  if (reservation.bookingType !== "karaoke") {
    throw new Error("VIP bookings check in with staff at the front desk");
  }

  if (reservation.paymentStatus !== "paid") {
    throw new Error("Payment is not complete yet - finish paying online first");
  }

  if (!["confirmed", "checked_in"].includes(reservation.status)) {
    throw new Error("This booking is not active");
  }

  const now = new Date();
  const earliest = singaEarliestCheckInAt(reservation.startsAt);
  if (now < earliest) {
    throw new Error(
      `Too early - check in from ${formatVenueTime(earliest)}`,
    );
  }

  const remainingMinutes = singaDurationFromReservation(
    reservation.startsAt,
    reservation.endsAt,
    now,
  );
  if (remainingMinutes < 5) {
    throw new Error(
      "Your booking window has ended or has less than 5 minutes left",
    );
  }

  if (reservation.status === "checked_in") {
    const sessions = demo
      ? demoListSinga(reservation.id)
      : await loadLatestSinga(reservation.id);
    const live = sessions.find(
      (session) =>
        isSessionLive(session, now) &&
        isStaffControlledSingaSession(reservation, session),
    );
    if (live) {
      return {
        reservation,
        sessionCode: live.sessionCode,
        remainingMinutes: singaRemainingMinutes(live.expiresAt, now),
        demo,
        alreadyCheckedIn: true,
      };
    }
  }

  const cleaningAlert = await activeCleaningAlertForReservation(
    reservation,
    now,
  );
  if (cleaningAlert) {
    throw new Error(
      `${reservation.resourceName} still needs its room reset. Alert staff before starting the room.`,
    );
  }

  const { session, remainingMinutes: minutes } = await checkInWithSinga(
    reservation,
    demo,
  );

  return {
    reservation,
    sessionCode: session.sessionCode,
    remainingMinutes: minutes,
    demo,
    alreadyCheckedIn: false,
  };
}

async function loadLatestSinga(reservationId: string) {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("singa_sessions")
    .select("*")
    .eq("reservation_id", reservationId)
    .order("created_at", { ascending: false });
  return (data ?? []).map((row) => rowToSinga(row as SingaRow));
}

export async function getReservationById(
  id: string,
  demo: boolean,
): Promise<Reservation | null> {
  if (demo) return demoGetReservation(id);
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return data ? rowToReservation(data as ReservationRow) : null;
}
