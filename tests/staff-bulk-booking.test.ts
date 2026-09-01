import { describe, expect, it, vi } from "vitest";
import {
  CompensatingBatchRollbackError,
  runCompensatingBatch,
} from "@/lib/booking/compensating-batch";
import {
  RESOURCES,
  staffBookingDurationRangeForResources,
} from "@/lib/constants";
import { validateStaffWalkInInput } from "@/lib/booking/staff-walkin";

describe("staff bulk booking policy", () => {
  it("requires an explicit payment confirmation for staff-created blocks", () => {
    const input = {
      resourceCode: "DI",
      guestName: "Paid guest",
      partySize: 1,
      durationMinutes: 60,
    };

    expect(() => validateStaffWalkInInput(input)).toThrow(
      "Confirm that payment was received",
    );
    expect(() =>
      validateStaffWalkInInput({ ...input, markPaid: true }),
    ).not.toThrow();
  });

  it("supports event blocks and the $500-minimum VIP without legacy add-ons", () => {
    expect(() =>
      validateStaffWalkInInput({
        resourceCode: "DI",
        guestName: "Company event",
        partySize: 1,
        durationMinutes: 120,
        markPaid: true,
        staffBookingKind: "event",
        singaMode: "none",
      }),
    ).not.toThrow();

    expect(() =>
      validateStaffWalkInInput({
        resourceCode: "VIPL",
        guestName: "VIP event",
        partySize: 1,
        durationMinutes: 120,
        markPaid: true,
        staffBookingKind: "event",
        vipBookingKind: "event",
      }),
    ).not.toThrow();

    expect(() =>
      validateStaffWalkInInput({
        resourceCode: "DI",
        guestName: "Invalid event start",
        partySize: 1,
        durationMinutes: 120,
        markPaid: true,
        staffBookingKind: "event",
        singaMode: "staff_timer",
      }),
    ).toThrow("cannot start a karaoke room automatically");

    expect(() =>
      validateStaffWalkInInput({
        resourceCode: "VIPL",
        guestName: "VIP guest",
        partySize: 1,
        durationMinutes: 120,
        markPaid: true,
        staffBookingKind: "paid_block",
        vipBookingKind: "walk_in",
      }),
    ).not.toThrow();

    expect(() =>
      validateStaffWalkInInput({
        resourceCode: "VIPL",
        guestName: "Legacy VIP guest",
        partySize: 1,
        durationMinutes: 120,
        markPaid: true,
        staffBookingKind: "paid_block",
        vipBookingKind: "walk_in",
        vipAddon: "drink_card",
      }),
    ).toThrow("without a separate add-on choice");
  });

  it("uses the compatible duration range across karaoke and VIP spaces", () => {
    const karaoke = RESOURCES.find(
      (resource) => resource.bookingType === "karaoke",
    )!;
    const vip = RESOURCES.find((resource) => resource.bookingType === "vip")!;

    expect(staffBookingDurationRangeForResources([karaoke])).toEqual({
      minHours: 1,
      maxHours: 6,
    });
    expect(staffBookingDurationRangeForResources([karaoke, vip])).toEqual({
      minHours: 2,
      maxHours: 6,
    });
    expect(staffBookingDurationRangeForResources([])).toBeNull();
  });

  it("creates every selected block when all writes succeed", async () => {
    const create = vi.fn(async (room: string) => ({ room }));
    const rollback = vi.fn(async () => undefined);

    await expect(
      runCompensatingBatch(["DI", "GR", "VIPL"], create, rollback),
    ).resolves.toEqual([{ room: "DI" }, { room: "GR" }, { room: "VIPL" }]);
    expect(rollback).not.toHaveBeenCalled();
  });

  it("removes earlier blocks when a later room conflicts", async () => {
    const removed: string[] = [];

    await expect(
      runCompensatingBatch(
        ["DI", "GR", "VIPL"],
        async (room) => {
          if (room === "VIPL") throw new Error("VIP 1 is already booked");
          return room;
        },
        async (room) => {
          removed.push(room);
        },
      ),
    ).rejects.toThrow("VIP 1 is already booked");

    expect(removed).toEqual(["GR", "DI"]);
  });

  it("surfaces a cleanup failure instead of reporting a clean rollback", async () => {
    await expect(
      runCompensatingBatch(
        ["DI", "GR"],
        async (room) => {
          if (room === "GR") throw new Error("conflict");
          return room;
        },
        async () => {
          throw new Error("database unavailable");
        },
      ),
    ).rejects.toBeInstanceOf(CompensatingBatchRollbackError);
  });
});
