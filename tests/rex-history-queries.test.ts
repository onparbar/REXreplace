import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchArchivedRexNumbers,
  fetchRexHistoryReservations,
  rexHistorySearchFilter,
} from "@/lib/supabase/booking-history-queries";
import { prepareRexHistoryImport } from "@/lib/reservations/rex-history";
import { rexExportRecord, rexImportOptions } from "./support/rex-history";
import { reservation } from "./support/reservation";

const database = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn(), in: vi.fn(),
  };
  return { query, from: vi.fn(() => query) };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: database.from }) }));
beforeEach(() => { vi.clearAllMocks(); database.query.range.mockReset(); database.query.in.mockReset(); });

describe("REX history query bounds and pagination", () => {
  it("reads beyond Supabase's 1000-row limit without silently losing older guests", async () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    database.query.range.mockResolvedValueOnce({ data: Array.from({ length: 1000 }, (_, index) => ({ ...row, reservation_number: `DI-${index}` })), error: null })
      .mockResolvedValueOnce({ data: [{ ...row, reservation_number: "DI-last" }], error: null });
    const results = await fetchRexHistoryReservations({ from: "2023-01-01", to: "2026-09-16", basis: "created" });
    expect(results).toHaveLength(1001);
    expect(results.at(-1)?.confirmationCode).toBe("DI-last");
    expect(database.query.range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(database.query.eq).toHaveBeenCalledWith("history_eligible", true);
    expect(database.query.gte).toHaveBeenCalledWith("created_day", "2023-01-01");
    expect(database.query.lte).toHaveBeenCalledWith("created_day", "2026-09-16");
    expect(database.query.lt).toHaveBeenCalledWith("reservation_day", expect.any(String));
  });

  it("surfaces a failed later page rather than showing partial history as complete", async () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    database.query.range.mockResolvedValueOnce({ data: Array(1000).fill(row), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "Unavailable" } });
    await expect(fetchRexHistoryReservations({})).rejects.toThrow("Unavailable");
  });

  it("normalizes coverage keys and does not request a database IN clause for empty keys", async () => {
    expect(await fetchArchivedRexNumbers([])).toEqual([]);
    expect(database.from).not.toHaveBeenCalled();
    database.query.in.mockResolvedValue({ data: [{ reservation_number: "DI-1234567" }], error: null });
    expect(await fetchArchivedRexNumbers([reservation({ confirmationCode: "DI -1234567 " })])).toEqual(["DI-1234567"]);
    expect(database.query.in).toHaveBeenCalledWith("reservation_number", ["DI-1234567"]);
  });

  it("quotes search input so commas, parentheses and wildcard characters cannot change filters", () => {
    const filter = rexHistorySearchFilter('Name,(guest)%_"');
    expect(filter).toContain('guest_name.ilike."%Name,(guest)');
    expect(filter).toContain('\\\\%\\\\_\\"');
    expect(rexHistorySearchFilter("+1 (330) 555-1234")).toContain('phone_digits.like."%3305551234%"');
  });
});
