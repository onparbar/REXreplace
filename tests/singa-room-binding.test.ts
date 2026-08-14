import { beforeEach, describe, expect, it, vi } from "vitest";

const singaMocks = vi.hoisted(() => ({
  createSingaCodes: vi.fn(),
  createSingaDeviceSession: vi.fn(),
  deleteSingaTimerSession: vi.fn(),
  listSingaTimerDevices: vi.fn(),
  updateSingaTimerSession: vi.fn(),
}));

vi.mock("@/lib/singa/client", () => singaMocks);

import { startSingaDeviceForRoom } from "@/lib/singa/session";

describe("Singa reserved-room starting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SINGA_DEVICE_ID_P;
    delete process.env.SINGA_DEVICE_ID_GR;
    delete process.env.SINGA_DEVICE_MAP_JSON;
    singaMocks.listSingaTimerDevices.mockResolvedValue([
      { id: "gem-device", name: "Gem Room" },
      { id: "prime-device", name: "Prime" },
    ]);
    singaMocks.createSingaDeviceSession.mockResolvedValue({
      id: "timer-1",
      expires_at: "2026-08-13T19:00:00.000Z",
    });
    singaMocks.updateSingaTimerSession.mockImplementation(
      async (id: string, expiresAt: string) => ({
        id,
        expires_at: expiresAt,
      }),
    );
  });

  it("starts only the Prime device for a Prime reservation", async () => {
    await startSingaDeviceForRoom("P", 61);

    expect(singaMocks.createSingaDeviceSession).toHaveBeenCalledWith(
      "prime-device",
      61,
    );
  });

  it("starts only the Gem device for a Gem reservation", async () => {
    await startSingaDeviceForRoom("GR", 41);

    expect(singaMocks.createSingaDeviceSession).toHaveBeenCalledWith(
      "gem-device",
      41,
    );
  });

  it("sets a guest-started room to the exact reservation end", async () => {
    const exactEnd = "2026-08-13T20:00:00.000Z";

    const session = await startSingaDeviceForRoom("P", 65, exactEnd);

    expect(singaMocks.createSingaDeviceSession).toHaveBeenCalledWith(
      "prime-device",
      65,
    );
    expect(singaMocks.updateSingaTimerSession).toHaveBeenCalledWith(
      "timer-1",
      exactEnd,
    );
    expect(session.expires_at).toBe(exactEnd);
  });

  it("prefers a configured device id and fails if it is stale", async () => {
    process.env.SINGA_DEVICE_ID_P = "missing-device";

    await expect(startSingaDeviceForRoom("P", 61)).rejects.toThrow(
      "Singa device missing-device was not found",
    );
    expect(singaMocks.createSingaDeviceSession).not.toHaveBeenCalled();
  });
});
