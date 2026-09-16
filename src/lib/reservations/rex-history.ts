import { resourceByCode } from "@/lib/constants";
import type {
  BookingHistoryReservation,
  RexHistoryReservation,
} from "@/lib/types/booking-history";
import type { Reservation } from "@/lib/types/reservation";
import { venueDateTimeToUtc } from "@/lib/venue-time";

export type RexHistoryRow = {
  reservation_number: string;
  resource_code: string | null;
  booking_type: "karaoke" | "vip" | null;
  guest_name: string;
  guest_email: string | null;
  guest_phone: string | null;
  phone_digits: string;
  party_size: number | null;
  reservation_day: string;
  created_day: string;
  starts_at: string;
  booked_at: string;
  source_status: string;
  payment_method: string | null;
  total_paid_cents: number | null;
  refunds_cents: number | null;
  balance_due_cents: number | null;
  net_revenue_cents: number | null;
  grand_total_cents: number | null;
  history_eligible: boolean;
  source_records: Record<string, string>[];
  source_sha256: string;
  imported_at: string;
};

export function normalizeRexReservationNumber(number: string): string {
  return number.replace(/\s+/g, "").toUpperCase();
}

export function isOperationalRexImport(reservation: Reservation): boolean {
  return (
    reservation.gotabSyncStatus === "rex_imported" ||
    Boolean(reservation.gotabReference?.toLowerCase().startsWith("rex:"))
  );
}

export function rexMoneyCents(value: string | undefined): number | null {
  const text = value?.trim() ?? "";
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function resourceCodeForExport(record: Record<string, string>): string | null {
  const packageName = record["Package Name"]?.trim().toLowerCase() ?? "";
  if (packageName.startsWith("disco inferno")) return "DI";
  if (packageName.startsWith("the gem room")) return "GR";
  if (packageName.startsWith("the ocean room")) return "OR";
  if (packageName.startsWith("the prime")) return "P";
  if (packageName.startsWith("royal room")) return "RR";
  if (packageName.startsWith("vip large") || packageName === "2 hour large vip") {
    return "VIPL";
  }
  if (packageName.startsWith("vip small")) return "VIPS";
  // REX's internal labels are intentionally different from the public cards.
  if (packageName === "vip 1") return "VIPS";
  if (packageName === "vip 2") return "VIPL";
  return null;
}

function parseLocalDate(value: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) throw new Error("Invalid REX calendar date");
  const day = `${match[3]}-${match[1]}-${match[2]}`;
  if (new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) !== day) {
    throw new Error("Invalid REX calendar date");
  }
  return day;
}

function parseStartTime(value: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(value.trim());
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 12 || Number(match[2]) > 59) {
    throw new Error("Invalid REX start time");
  }
  return {
    hour: Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0),
    minute: Number(match[2]),
  };
}

function optionalText(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  return !text || text === "-" || text.toLowerCase() === "null" ? null : text;
}

/** Deterministic keys make repeated imports safe; every duplicate variant is retained. */
export function prepareRexHistoryImport(
  records: Record<string, string>[],
  options: { importedAt: string; sourceSha256: string; beforeDay: string },
): RexHistoryRow[] {
  const groups = new Map<string, Record<string, string>[]>();
  for (const record of records) {
    const number = normalizeRexReservationNumber(record["Reservation Number"] ?? "");
    if (!number) throw new Error("REX reservation number is missing");
    const existing = groups.get(number) ?? [];
    existing.push(record);
    groups.set(number, existing);
  }

  return [...groups.entries()].map(([number, variants]) => {
    const first = variants[0];
    if (first.Venue !== "On Par Bar") throw new Error(`Unexpected REX venue: ${number}`);
    const reservationDay = parseLocalDate(first["Reservation Date"]);
    if (reservationDay >= options.beforeDay) {
      throw new Error(`REX archive contains a current or future reservation: ${number}`);
    }
    const start = parseStartTime(first["Start Time"]);
    const created = /^(\d{2}\/\d{2}\/\d{4}) (\d{2}):(\d{2})$/.exec(first["Created Date"]);
    if (!created || Number(created[2]) > 23 || Number(created[3]) > 59) {
      throw new Error(`REX creation date is missing or invalid: ${number}`);
    }
    const createdDay = parseLocalDate(created[1]);
    const resourceCode = resourceCodeForExport(first);
    const totalPaid = rexMoneyCents(first["Total Paid"]);
    const refunds = first.Refunds === "-" ? 0 : rexMoneyCents(first.Refunds);
    const balanceDue = rexMoneyCents(first["Balance Due"]);
    const agreementFields = [
      "Reservation Date", "Start Time", "Created Date", "Package Name",
      "Status", "Total Paid", "Refunds", "Balance Due", "Grand Total",
      "First Name", "Last Name", "Phone Number", "Email", "Venue",
    ];
    const variantsAgree = variants.every((variant) =>
      agreementFields.every((field) => variant[field] === first[field]),
    );
    const partySize = Number(first["Number of Guests"]);
    return {
      reservation_number: number,
      resource_code: resourceCode,
      booking_type: resourceCode ? resourceByCode(resourceCode)!.bookingType : null,
      guest_name: optionalText(first["Guest Name"]) ??
        [first["First Name"], first["Last Name"]].filter(Boolean).join(" ").trim(),
      // Only the archive's strict phone + name match is assigned as an email.
      guest_email: first["Email Match Basis"] === "Same normalized phone and name; one email"
        ? optionalText(first.Email)
        : null,
      guest_phone: optionalText(first["Phone Number"]),
      phone_digits: first["Normalized Phone Digits"] ?? first["Phone Number"].replace(/\D/g, ""),
      party_size: Number.isSafeInteger(partySize) && partySize >= 0 ? partySize : null,
      reservation_day: reservationDay,
      created_day: createdDay,
      starts_at: venueDateTimeToUtc(reservationDay, start.hour, start.minute).toISOString(),
      booked_at: venueDateTimeToUtc(createdDay, Number(created[2]), Number(created[3])).toISOString(),
      source_status: first.Status,
      payment_method: optionalText(first["Payment method"]),
      total_paid_cents: totalPaid,
      refunds_cents: refunds,
      balance_due_cents: balanceDue,
      net_revenue_cents: rexMoneyCents(first["Net Revenue"]),
      grand_total_cents: rexMoneyCents(first["Grand Total"]),
      history_eligible: Boolean(
        resourceCode && variantsAgree && first.Status === "ok" &&
        totalPaid !== null && totalPaid > 0 && refunds === 0 && balanceDue === 0,
      ),
      source_records: variants,
      source_sha256: options.sourceSha256,
      imported_at: options.importedAt,
    };
  });
}

function recordedVipAddon(records: Record<string, string>[]): Reservation["vipAddon"] {
  const text = records.map((record) => [
    record["Add-On Items"], record["Additional Activities"], record["Add Ons"], record.Notes,
  ].filter(Boolean).join(" ")).join(" ").toLowerCase();
  const drink = /drink card|prepaid card/.test(text);
  const golf = /mini.?golf|golf token/.test(text);
  if (drink === golf) return null;
  return drink ? "drink_card" : "mini_golf_tokens";
}

export function rexHistoryRowToReservation(row: RexHistoryRow): RexHistoryReservation {
  const resource = resourceByCode(row.resource_code ?? "");
  if (!resource || !row.booking_type) throw new Error("Unsupported REX history resource");
  return {
    id: `rex-history:${row.reservation_number}`,
    confirmationCode: row.reservation_number,
    resourceCode: resource.code,
    resourceName: resource.name,
    bookingType: row.booking_type,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone,
    partySize: row.party_size ?? 0,
    startsAt: row.starts_at,
    endsAt: null,
    durationMinutes: null,
    priceCents: row.total_paid_cents ?? 0,
    paymentStatus: row.history_eligible ? "paid" : "pending",
    status: row.history_eligible ? "completed" : "cancelled",
    notes: optionalText(row.source_records[0]?.Notes),
    enteredByEmployeeName: null,
    gotabReference: `rex-history:${row.reservation_number}`,
    reservationToken: null,
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: "rex_history_imported",
    vipAddon: row.booking_type === "vip" ? recordedVipAddon(row.source_records) : null,
    vipBookingKind: null,
    createdAt: row.booked_at,
    updatedAt: row.booked_at,
    rexArchive: {
      reservationNumber: row.reservation_number,
      reservationDay: row.reservation_day,
      createdDay: row.created_day,
      sourceStatus: row.source_status,
      paymentMethod: row.payment_method,
      totalPaidCents: row.total_paid_cents,
      refundsCents: row.refunds_cents,
      balanceDueCents: row.balance_due_cents,
      netRevenueCents: row.net_revenue_cents,
      grandTotalCents: row.grand_total_cents,
      eligibleForHistory: row.history_eligible,
      importedAt: row.imported_at,
      sourceRecords: row.source_records,
    },
  };
}

export function mergeRexBookingHistory(
  local: Reservation[],
  archives: RexHistoryReservation[],
  operationalRex: Reservation[],
  archivedNumbers: string[],
): BookingHistoryReservation[] {
  const covered = new Set(archivedNumbers.map(normalizeRexReservationNumber));
  const originals = new Map(operationalRex.map((reservation) => [
    normalizeRexReservationNumber(reservation.confirmationCode), reservation,
  ]));
  const merged = archives.map((archive) => {
    const original = originals.get(archive.confirmationCode);
    if (!original) return archive;
    const sameStart = new Date(original.startsAt).getTime() === new Date(archive.startsAt).getTime() &&
      Number.isFinite(new Date(original.endsAt).getTime()) &&
      new Date(original.endsAt).getTime() > new Date(original.startsAt).getTime() &&
      Number.isFinite(original.durationMinutes) && original.durationMinutes > 0;
    return {
      ...archive,
      endsAt: sameStart ? original.endsAt : null,
      durationMinutes: sameStart ? original.durationMinutes : null,
      vipAddon: archive.vipAddon ?? original.vipAddon,
    };
  });
  return [
    ...local.filter((reservation) => !isOperationalRexImport(reservation) ||
      !covered.has(normalizeRexReservationNumber(reservation.confirmationCode))),
    ...merged,
  ];
}
