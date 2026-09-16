import { describe, expect, it } from "vitest";
import {
  mergeRexBookingHistory,
  normalizeRexReservationNumber,
  prepareRexHistoryImport,
  rexHistoryRowToReservation,
  rexMoneyCents,
} from "@/lib/reservations/rex-history";
import {
  bookingHistorySourceLabel,
  filterSalesHistoryReservations,
  groupReservationsByHistoryWeekday,
  historyDateForReservation,
} from "@/lib/reservations/history";
import { buildBookingHistoryCsv } from "@/lib/reservations/history-csv";
import { reservation } from "./support/reservation";
import { rexExportRecord, rexImportOptions } from "./support/rex-history";

describe("isolated REX historical import", () => {
  it("preserves original dates, contacts, payments and unknown end times", () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    expect(row.history_eligible).toBe(true);
    expect(row.guest_email).toBe("example@test.invalid");
    expect(row.starts_at).toBe("2024-07-04T23:30:00.000Z");
    expect(row.booked_at).toBe("2024-06-30T19:25:00.000Z");
    const archived = rexHistoryRowToReservation(row);
    expect(archived.durationMinutes).toBeNull();
    expect(archived.endsAt).toBeNull();
    expect(archived.reservationToken).toBeNull();
    expect(archived.gotabTabUuid).toBeNull();
    expect(archived.createdAt).not.toBe(archived.rexArchive.importedAt);
    expect(bookingHistorySourceLabel(archived)).toBe("REX import");
    expect(filterSalesHistoryReservations([archived], true)).toEqual([archived]);
    expect(filterSalesHistoryReservations([archived])).toEqual([]);
  });

  it.each<Record<string, string>>([
    { Status: "unpaid" }, { Status: "cancelled" }, { Status: "cancelledNoRefund" },
    { Status: "delete" }, { "Balance Due": "39.00" }, { Refunds: "1.00" },
    { "Total Paid": "0" }, { "Total Paid": "-" }, { "Balance Due": "-" },
    { Refunds: "" }, { "Package Name": "Corporate Bowling Res" },
  ])("retains but does not count non-sale record %j", (patch) => {
    const [row] = prepareRexHistoryImport([rexExportRecord(patch)], rexImportOptions);
    expect(row.history_eligible).toBe(false);
    expect(row.source_records).toHaveLength(1);
    if (row.resource_code) expect(filterSalesHistoryReservations([rexHistoryRowToReservation(row)], true)).toEqual([]);
  });

  it("never assigns a candidate email to the guest", () => {
    const [row] = prepareRexHistoryImport([rexExportRecord({ "Email Match Basis": "Ambiguous: same phone/name has multiple emails" })], rexImportOptions);
    expect(row.guest_email).toBeNull();
    expect(row.source_records[0].Email).toBe("example@test.invalid");
  });

  it("normalizes duplicate keys and keeps conflicting refund variants without counting twice", () => {
    const records = [rexExportRecord({ Refunds: "39.00" }), rexExportRecord({ "Reservation Number": "DI-1234567", Refunds: "237.00" })];
    const rows = prepareRexHistoryImport(records, rexImportOptions);
    expect(rows).toHaveLength(1);
    expect(rows[0].history_eligible).toBe(false);
    expect(rows[0].source_records).toEqual(records);
    expect(normalizeRexReservationNumber(" VIP 1 - 12 ")).toBe("VIP1-12");
    expect(prepareRexHistoryImport(records, rexImportOptions)).toEqual(rows);
  });

  it("rejects current/future slots and invalid dates rather than creating calendar inventory", () => {
    expect(() => prepareRexHistoryImport([rexExportRecord({ "Reservation Date": "09/16/2026" })], rexImportOptions)).toThrow("current or future");
    expect(() => prepareRexHistoryImport([rexExportRecord({ "Reservation Date": "02/30/2024" })], rexImportOptions)).toThrow("Invalid REX");
    expect(() => prepareRexHistoryImport([rexExportRecord({ "Start Time": "13:00PM" })], rexImportOptions)).toThrow("start time");
    expect(() => prepareRexHistoryImport([rexExportRecord({ "Created Date": "" })], rexImportOptions)).toThrow("creation date");
    expect(() => prepareRexHistoryImport([rexExportRecord({ Venue: "Another venue" })], rexImportOptions)).toThrow("Unexpected REX venue");
  });

  it.each([
    ["VIP Large-Hidden", "VIPL"], ["VIP Small", "VIPS"], ["VIP 1", "VIPS"],
    ["VIP 2", "VIPL"], ["The Prime - HIDDEN", "P"], ["Royal Room-Hidden", "RR"],
    ["The Gem Room-Hidden", "GR"], ["The Ocean Room", "OR"],
  ])("maps legacy %s to its actual staff resource %s", (packageName, code) => {
    const [row] = prepareRexHistoryImport([rexExportRecord({ "Package Name": packageName })], rexImportOptions);
    expect(row.resource_code).toBe(code);
  });

  it("uses the export's day label and DST-aware local creation times", () => {
    const [row] = prepareRexHistoryImport([rexExportRecord({ "Reservation Date": "12/01/2024", "Start Time": "12:30 AM", "Created Date": "11/30/2024 22:00" })], rexImportOptions);
    expect(row.starts_at).toBe("2024-12-01T05:30:00.000Z");
    expect(row.booked_at).toBe("2024-12-01T03:00:00.000Z");
    const archived = rexHistoryRowToReservation(row);
    expect(historyDateForReservation(archived, "reservation")).toBe("2024-12-01");
    expect(historyDateForReservation(archived, "created")).toBe("2024-11-30");
    const groups = groupReservationsByHistoryWeekday([archived], "2024-11-25", "2024-12-08", "created");
    expect(groups).toHaveLength(7);
    expect(groups[5].reservations).toEqual([archived]);
  });

  it("deduplicates prior REX imports and enriches only known matching durations", () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    const archived = rexHistoryRowToReservation(row);
    const original = reservation({ id: "original", confirmationCode: "DI -1234567 ", startsAt: archived.startsAt, endsAt: "2024-07-05T01:30:00.000Z", durationMinutes: 120, gotabSyncStatus: "rex_imported" });
    const current = reservation({ id: "current", gotabTabUuid: "real-tab" });
    const merged = mergeRexBookingHistory([original, current], [archived], [original], [row.reservation_number]);
    expect(merged.map((r) => r.id)).toEqual(["current", archived.id]);
    expect(merged[1].durationMinutes).toBe(120);
    expect(merged[1].createdAt).toBe(archived.createdAt);
    const moved = { ...original, startsAt: "2024-07-05T23:30:00.000Z" };
    expect(mergeRexBookingHistory([], [archived], [moved], [row.reservation_number])[0].durationMinutes).toBeNull();
    // A covered old import must not appear on its import date instead of its booking date.
    expect(mergeRexBookingHistory([original], [], [original], [row.reservation_number])).toEqual([]);
  });

  it("leaves current bookings and payment evidence untouched", () => {
    const current = reservation({ gotabTabUuid: "real-tab", gotabSyncStatus: "paid_matched", priceCents: 6200 });
    expect(mergeRexBookingHistory([current], [], [], [])).toEqual([current]);
  });

  it("exports unknown duration/end as blanks and includes original payment metadata", () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    const csv = buildBookingHistoryCsv([rexHistoryRowToReservation(row)], { basis: "reservation", from: "2024-01-01", to: "2024-12-31" });
    expect(csv).toContain('"2024-07-04T23:30:00.000Z","","","Example Guest"');
    expect(csv).toContain('"ok","GoTab","78.00","0.00","0.00"');
  });

  it("parses exact recorded money without guessing missing values", () => {
    expect(rexMoneyCents("62.24")).toBe(6224);
    expect(rexMoneyCents("-")).toBeNull();
    expect(rexMoneyCents("" )).toBeNull();
    expect(rexMoneyCents("62.241")).toBeNull();
  });
});
