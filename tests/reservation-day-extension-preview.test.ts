import { describe, expect, it } from "vitest";
import { reservation } from "./support/reservation";
import { PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { buildReservationDayExtensionSms, previewExtensionReceipt, reservationDayExtensionChoices, reservationDayReminderPlan } from "@/lib/booking/reservation-day-extension-preview";

const source = reservation({ resourceCode: "P", resourceName: "The Prime", durationMinutes: 120, priceCents: 13800,
  gotabTabUuid: "verified-tab", startsAt: "2026-12-05T23:00:00Z", endsAt: "2026-12-06T01:00:00Z", createdAt: "2026-12-01T15:00:00Z" });
const now = new Date("2026-12-05T15:00:00Z");
const plan = (patch = {}, input = {}) => reservationDayReminderPlan({ ...source, ...patch }, { now, confirmationSentAt: "2026-12-01T15:01:00Z", ...input });

describe("reservation-day reminder preview", () => {
  it("is due at 10 AM Eastern on the reservation's venue day, not the UTC date", () => {
    expect(plan()).toMatchObject({ eligible: true, dueAt: "2026-12-05T15:00:00.000Z" });
    expect(plan({}, {now: new Date("2026-12-05T14:59:59Z")})).toMatchObject({ eligible: false, dueAt: "2026-12-05T15:00:00.000Z" });
    expect(plan({}, {now: new Date("2026-12-04T15:00:00Z")})).toMatchObject({ eligible: false });
    expect(plan({}, {now: new Date("2026-12-06T02:00:00Z")})).toMatchObject({ eligible: false });
  });
  it("stays at 10 AM local time during daylight saving time", () => {
    const summer = { ...source, startsAt: "2027-06-05T22:00:00Z", endsAt: "2027-06-06T00:00:00Z" };
    expect(reservationDayReminderPlan(summer, { now: new Date("2027-06-05T14:00:00Z"), confirmationSentAt: "2027-06-01T15:00:00Z" })).toMatchObject({ eligible: true, dueAt: "2027-06-05T14:00:00.000Z" });
  });
  it("excludes launch-day reservations and starts with the next Eastern day, without excluding existing prepaid bookings", () => {
    expect(plan({}, { rolloutActivatedAt: "2026-12-05T18:00:00Z" })).toMatchObject({ eligible: false, dueAt: null });
    // December 5 UTC is still the evening of December 4 in Ohio.
    expect(plan({}, { rolloutActivatedAt: "2026-12-05T02:00:00Z" })).toMatchObject({ eligible: true, dueAt: "2026-12-05T15:00:00.000Z" });
    expect(plan({}, { rolloutActivatedAt: "invalid" }).eligible).toBe(false);
    expect(plan({ startsAt: "2026-12-06T05:15:00Z", endsAt: "2026-12-06T06:15:00Z" }, {
      now: new Date("2026-12-06T05:10:00Z"), rolloutActivatedAt: "2026-12-05T18:00:00Z",
    }).eligible).toBe(false);
    const tomorrow = { startsAt: "2026-12-06T23:00:00Z", endsAt: "2026-12-07T01:00:00Z" };
    expect(plan(tomorrow, { now: new Date("2026-12-06T14:59:59Z"), rolloutActivatedAt: "2026-12-05T18:00:00Z" }).eligible).toBe(false);
    expect(plan(tomorrow, { now: new Date("2026-12-06T15:00:00Z"), rolloutActivatedAt: "2026-12-05T18:00:00Z" })).toMatchObject({ eligible: true, dueAt: "2026-12-06T15:00:00.000Z" });
  });
  it("waits for the paid confirmation, spaces same-day messages, and skips repeat sends", () => {
    expect(plan({}, { confirmationSentAt: null }).eligible).toBe(false);
    expect(plan({}, { alreadySent: true }).eligible).toBe(false);
    expect(plan({}, {now: new Date("2026-12-05T17:02:00Z"), confirmationSentAt: "2026-12-05T17:00:00Z"})).toMatchObject({ eligible: false, dueAt: "2026-12-05T17:05:00.000Z" });
    expect(plan({}, {now: new Date("2026-12-05T17:05:00Z"), confirmationSentAt: "2026-12-05T17:00:00Z"}).eligible).toBe(true);
  });
  it("never targets VIPs, unpaid/voided/cancelled/staff bookings, missing phones, or maximum-length bookings", () => {
    for (const patch of [{bookingType:"vip"}, {paymentStatus:"pending"}, {status:"cancelled"}, {status:"pending_payment"}, {gotabSyncStatus:"voided"}, {gotabTabUuid:null}, {guestPhone:null}, {gotabSyncStatus:"staff_payment_confirmed"}, {enteredByEmployeeName:"Staff"}, {durationMinutes:180}, {startsAt:"invalid"}]) {
      expect(plan(patch).eligible).toBe(false);
    }
  });
  it("does not send a reminder after midnight for the prior operating day", () => {
    const midnight = { startsAt: "2026-12-06T03:30:00Z", endsAt: "2026-12-06T05:30:00Z" };
    expect(plan(midnight)).toMatchObject({ eligible: true, dueAt: "2026-12-05T15:00:00.000Z" });
    expect(plan(midnight, {now:new Date("2026-12-06T05:10:00Z")})).toMatchObject({ eligible: false });
  });
});

describe("add-only extension preview", () => {
  it("allows a prepaid room to extend before check-in, charges only the package difference, and caps the total at 3 hours", () => {
    const choices = reservationDayExtensionChoices(source, [], PARTY_ROOM_PREVIEW_PRICING, now);
    expect(choices[0]).toMatchObject({ hours:1, available:true, priceCents:4700, startsAt:new Date(source.endsAt).toISOString(), endsAt:"2026-12-06T02:00:00.000Z" });
    expect(choices.slice(1).every(c => !c.available)).toBe(true);
  });
  it("uses the same extended-end anchor when the current room is already running", () => {
    const active = { ...source, status: "checked_in" as const };
    const choices = reservationDayExtensionChoices(active, [], PARTY_ROOM_PREVIEW_PRICING, new Date("2026-12-06T00:15Z"), "2026-12-06T01:01:00Z");
    expect(choices[0]).toMatchObject({ startsAt:"2026-12-06T01:01:00.000Z", endsAt:"2026-12-06T02:01:00.000Z", priceCents:4700 });
  });
  it("blocks local bookings and EventHost bookings with the same 20-minute cleaning gap", () => {
    for (const id of ["next-booking", "tripleseat-next-booking"]) {
      const conflict = { ...source, id, startsAt:"2026-12-06T02:10:00Z", endsAt:"2026-12-06T03:10:00Z" };
      expect(reservationDayExtensionChoices(source, [source, conflict], PARTY_ROOM_PREVIEW_PRICING, now)[0]).toMatchObject({ available:false, reason:"Next booking needs its 20-minute reset" });
      expect(reservationDayExtensionChoices(source, [{ ...conflict, startsAt:"2026-12-06T02:20:00Z" }], PARTY_ROOM_PREVIEW_PRICING, now)[0].available).toBe(true);
    }
  });
  it("rejects extensions past closing, after expiry, on another day, or for an unpaid/cancelled room", () => {
    const late = { ...source, startsAt:"2026-12-06T03:30:00Z", endsAt:"2026-12-06T05:30:00Z" };
    expect(reservationDayExtensionChoices(late, [], PARTY_ROOM_PREVIEW_PRICING, now)[0].available).toBe(false);
    for (const r of [{ ...source, paymentStatus:"pending" as const }, { ...source, status:"cancelled" as const }]) {
      expect(reservationDayExtensionChoices(r, [], PARTY_ROOM_PREVIEW_PRICING, now)).toEqual([]);
    }
    expect(reservationDayExtensionChoices(source, [], PARTY_ROOM_PREVIEW_PRICING, new Date(source.endsAt))).toEqual([]);
    expect(reservationDayExtensionChoices(source, [], PARTY_ROOM_PREVIEW_PRICING, new Date("2026-12-04T16:00Z"))).toEqual([]);
  });
  it("explains the link without promising availability or asking for a room code", () => {
    const message = buildReservationDayExtensionSms(source, "https://example.com/add-time/token");
    expect(message).toContain("pay only the difference"); expect(message).toContain("subject to availability");
    expect(message).toContain("https://example.com/add-time/token"); expect(message).toContain("Reply STOP");
    const choice = reservationDayExtensionChoices(source, [], PARTY_ROOM_PREVIEW_PRICING, now)[0];
    expect(previewExtensionReceipt(source, choice, false)).toContain("Your room has not started");
    expect(previewExtensionReceipt(source, choice, false)).toContain("public karaoke space (not your room)");
    expect(previewExtensionReceipt(source, choice, true)).toContain("No new check-in is needed");
  });
});
