import { describe, expect, it } from "vitest";
import { mergeScheduleReservations, scheduleIssues, timelineLanes } from "@/lib/entertainment-schedule/reconcile";
import { overlapsExisting } from "@/lib/reservations/availability";
import { reservation } from "./support/reservation";

const local = () => reservation({
  guestName: "Company (Large Group Event)", gotabSyncStatus: "staff_event_booking",
  startsAt: "2026-09-17T21:00:00+00:00", endsAt: "2026-09-18T00:00:00+00:00", durationMinutes: 180,
});
const external = () => reservation({
  id: "tripleseat-resource-1", confirmationCode: "EVENT-42", guestName: "Company",
  gotabSyncStatus: "external_schedule", startsAt: "2026-09-17T21:00:00.000Z",
  endsAt: "2026-09-18T00:00:00.000Z", durationMinutes: 180,
});

describe("EventHost schedule reconciliation", () => {
  it("compares instants instead of differently formatted timestamp strings", () => {
    expect(mergeScheduleReservations([local()], [external()])).toEqual([local()]);
    expect(mergeScheduleReservations([local()], [{ ...external(), startsAt: "2026-09-17T17:00:00-04:00" }])).toHaveLength(1);
  });

  it("preserves and flags changed EventHost times without overwriting staff data", () => {
    const copy = { ...local(), endsAt: "2026-09-17T23:00:00+00:00", durationMinutes: 120 };
    const rows = mergeScheduleReservations([copy], [external()]);
    expect(rows).toHaveLength(2);
    expect(rows.find(row => row.id === copy.id)?.endsAt).toBe(copy.endsAt);
    expect(rows.find(row => row.id === external().id)?.endsAt).toBe(external().endsAt);
    expect(scheduleIssues(rows)[0].kind).toBe("timing_difference");
    expect(overlapsExisting(rows, "DI", "2026-09-17T23:30:00Z", "2026-09-18T00:30:00Z")).toBe(true);
  });

  it("does not mistake paid customers, cash bookings, or unrelated staff events for copies", () => {
    for (const booking of [
      { ...local(), gotabSyncStatus: "synced", gotabTabUuid: "paid-tab" },
      { ...local(), gotabTabUuid: "paid-tab" },
      { ...local(), gotabSyncStatus: "staff_paid_block" },
      { ...local(), guestName: "Different Company" },
      { ...local(), resourceCode: "GR" },
    ]) expect(mergeScheduleReservations([booking], [external()])).toHaveLength(2);
  });

  it("never lets a cancelled or unpaid copy hide an EventHost hold", () => {
    expect(mergeScheduleReservations([{ ...local(), status: "cancelled" }], [external()])).toHaveLength(2);
    expect(mergeScheduleReservations([{ ...local(), paymentStatus: "pending" }], [external()])).toHaveLength(2);
  });

  it("recognizes VIP prep round trips by booking ID rather than matching names", () => {
    const vip = { ...local(), resourceCode: "VIPS", bookingType: "vip" as const, gotabSyncStatus: "synced", gotabTabUuid: "paid-tab" };
    const echo = { ...external(), resourceCode: "VIPS", bookingType: "vip" as const,
      guestName: "Company VIP", confirmationCode: `EVENT-vip-${vip.id}` };
    expect(mergeScheduleReservations([vip], [echo])).toEqual([vip]);
    expect(mergeScheduleReservations([vip], [{ ...echo, confirmationCode: "EVENT-vip-different-id" }])).toHaveLength(2);
    const changed = { ...echo, endsAt: "2026-09-18T01:00:00Z" };
    expect(mergeScheduleReservations([vip], [changed])).toEqual([vip]);
    expect(scheduleIssues(mergeScheduleReservations([vip], [changed]))).toEqual([]);
    expect(mergeScheduleReservations([vip], [{ ...changed, resourceCode: "VIPL" }])).toEqual([vip]);
  });

  it("retains deletions and room changes without fabricating database updates", () => {
    expect(mergeScheduleReservations([], [])).toEqual([]);
    expect(mergeScheduleReservations([local()], [])).toEqual([local()]);
    expect(mergeScheduleReservations([local()], [{ ...external(), resourceCode: "GR" }])).toHaveLength(2);
  });

  it("flags a staff copy even when the source moved to a non-overlapping time that day", () => {
    const moved = { ...external(), startsAt: "2026-09-17T17:00:00Z", endsAt: "2026-09-17T19:00:00Z" };
    expect(scheduleIssues([local(), moved])[0].kind).toBe("timing_difference");
    const nextDay = { ...moved, startsAt: "2026-09-18T17:00:00Z", endsAt: "2026-09-18T19:00:00Z" };
    expect(scheduleIssues([local(), nextDay])).toEqual([]);
  });
});

describe("schedule conflict visibility", () => {
  it("distinguishes an actual paid-customer overlap from a cleaning gap", () => {
    const customer = reservation({ id: "customer", startsAt: "2026-09-17T23:30:00Z", endsAt: "2026-09-18T02:30:00Z", gotabSyncStatus: "rex_imported" });
    expect(scheduleIssues([external(), customer])[0].kind).toBe("overlap");
    expect(scheduleIssues([external(), { ...customer, startsAt: "2026-09-18T00:19:00Z" }])[0].kind).toBe("cleaning_buffer");
    expect(scheduleIssues([external(), { ...customer, startsAt: "2026-09-18T00:20:00Z" }])).toEqual([]);
  });

  it("ignores inactive, unpaid, other-room, and live overlay rows", () => {
    for (const patch of [{ status: "cancelled" as const }, { status: "completed" as const },
      { paymentStatus: "pending" as const }, { resourceCode: "GR" }, { id: "live-singa-DI-1" }]) {
      expect(scheduleIssues([external(), { ...local(), ...patch }])).toEqual([]);
    }
  });

  it("lays out every overlap on a separate lane, with touching blocks sharing a lane", () => {
    const a = external();
    const b = { ...local(), endsAt: "2026-09-17T23:00:00Z" };
    const c = reservation({ id: "customer", startsAt: "2026-09-17T23:30:00Z", endsAt: "2026-09-18T02:30:00Z" });
    const result = timelineLanes([c, b, a]);
    expect(result.count).toBe(2);
    expect(result.lanes.get(a.id)).not.toBe(result.lanes.get(b.id));
    expect(result.lanes.get(a.id)).not.toBe(result.lanes.get(c.id));
    expect(timelineLanes([a, { ...c, startsAt: a.endsAt }]).count).toBe(1);
    expect(timelineLanes([]).count).toBe(1);
  });
});
