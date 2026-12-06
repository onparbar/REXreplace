import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkTwilioConnection,
  sendSms,
} from "@/lib/sms/twilio";

function configureTwilio() {
  vi.stubEnv("TWILIO_ACCOUNT_SID", "AC123");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "secret");
  vi.stubEnv("TWILIO_PHONE_NUMBER", "+18775550123");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Twilio REST delivery", () => {
  it("sends URL-encoded SMS requests without the Node Twilio SDK", async () => {
    configureTwilio();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ sid: "SM123" }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendSms("3305550123", "Payment link: https://pay.example"))
      .resolves.toBe(true);

    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/Accounts/AC123/Messages.json");
    expect(request.headers).toMatchObject({
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    });
    expect(String(request.body)).toContain("To=%2B13305550123");
    expect(String(request.body)).toContain("Payment+link%3A");
  });

  it("retries one transient provider failure", async () => {
    configureTwilio();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendSms("3305550123", "Test message")).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("checks credentials without sending a message", async () => {
    configureTwilio();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ sid: "AC123" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(checkTwilioConnection()).resolves.toEqual({
      configured: true,
      healthy: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).not.toMatchObject({ method: "POST" });
  });
  it("does not retry an ambiguous reservation-day reminder send", async () => {
    configureTwilio();
    const fetchMock = vi.fn().mockRejectedValue(new Error("Response lost"));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendSms("3305550123", "Reservation-day reminder", { singleAttempt: true })).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
