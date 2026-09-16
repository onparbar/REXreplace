import { describe, expect, it } from "vitest";
import {
  bookingHistoryCsvFilename,
  buildBookingHistoryCsv,
} from "@/lib/reservations/history-csv";
import { reservation } from "./support/reservation";

describe("booking history CSV", () => {
  it("exports the selected basis, range, contact details, and booking metadata", () => {
    const csv = buildBookingHistoryCsv(
      [
        reservation({
          id: "reservation-id",
          guestName: "Catherine Rhodes",
          guestEmail: "catherine@example.com",
          guestPhone: "+13309906737",
          createdAt: "2026-09-15T12:00:00.000Z",
          enteredByEmployeeName: "Derek Pethel",
          gotabTabUuid: "gotab-tab",
          notes: "Walk-in (staff)",
        }),
      ],
      {
        basis: "created",
        from: "2026-09-14",
        to: "2026-09-20",
      },
    );

    expect(csv).toContain('"Range Basis","Range Start","Range End"');
    expect(csv).toContain('"Date booked","2026-09-14","2026-09-20"');
    expect(csv).toContain('"Catherine Rhodes","catherine@example.com"');
    expect(csv).toContain('"\'+13309906737"');
    expect(csv).toContain('"Derek Pethel"');
    expect(csv).toContain('"gotab-tab"');
  });

  it("guards spreadsheet cells against formula execution", () => {
    const csv = buildBookingHistoryCsv(
      [reservation({ guestName: "=HYPERLINK(\"https://example.com\")" })],
      {
        basis: "reservation",
        from: "2026-09-14",
        to: "2026-09-20",
      },
    );

    expect(csv).toContain('"\'=HYPERLINK(""https://example.com"")"');
  });

  it("creates a basis-specific filename", () => {
    expect(
      bookingHistoryCsvFilename(
        "reservation",
        "2026-09-01",
        "2026-09-30",
      ),
    ).toBe("on-par-bookings-reservation-date-2026-09-01-to-2026-09-30.csv");
  });
});
