import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readJsonBody } from "@/lib/http-input";
import {
  isPlausibleUsPhoneNumber,
  normalizePhone,
  phonesMatch,
} from "@/lib/phone";
import { consumeRateLimit } from "@/lib/rate-limit";
import {
  matchesCheckInCode,
  matchesCheckInPhone,
} from "@/lib/booking/checkin";
import { isGoTabPhoneValidationError } from "@/lib/booking/checkout";
import { reservation } from "./support/reservation";

afterEach(() => vi.useRealTimers());

describe("public API input boundaries", () => {
  it("accepts JSON objects and rejects malformed, array, and oversized bodies", async () => {
    const valid = new NextRequest("https://example.com/api/checkin", {
      method: "POST",
      body: JSON.stringify({ phone: "3309906663" }),
    });
    expect(await readJsonBody<{ phone: string }>(valid)).toEqual({
      phone: "3309906663",
    });

    const malformed = new NextRequest("https://example.com/api/checkin", {
      method: "POST",
      body: "{not-json",
    });
    expect(await readJsonBody(malformed)).toBeNull();

    const array = new NextRequest("https://example.com/api/checkin", {
      method: "POST",
      body: "[]",
    });
    expect(await readJsonBody(array)).toBeNull();

    const oversized = new NextRequest("https://example.com/api/checkin", {
      method: "POST",
      body: JSON.stringify({ value: "x".repeat(200) }),
    });
    expect(await readJsonBody(oversized, 64)).toBeNull();
  });

  it("enforces and resets per-client rate limits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T16:00:00Z"));
    const request = new NextRequest("https://example.com/api/checkin", {
      headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
    });
    expect(consumeRateLimit(request, "test-window", 2, 60_000).allowed).toBe(true);
    expect(consumeRateLimit(request, "test-window", 2, 60_000).allowed).toBe(true);
    expect(consumeRateLimit(request, "test-window", 2, 60_000)).toMatchObject({
      allowed: false,
      retryAfterSeconds: 60,
    });
    vi.advanceTimersByTime(60_001);
    expect(consumeRateLimit(request, "test-window", 2, 60_000).allowed).toBe(true);
  });
});

describe("kiosk identity matching", () => {
  it("normalizes common US phone formats and rejects short input", () => {
    expect(normalizePhone("(330) 990-6663")).toBe("+13309906663");
    expect(phonesMatch("+1 330 990 6663", "330-990-6663")).toBe(true);
    expect(() => normalizePhone("990-6663")).toThrow("Invalid phone number");
  });

  it("accepts plausible customer numbers and rejects obvious fake numbers", () => {
    expect(isPlausibleUsPhoneNumber("(330) 990-6663")).toBe(true);
    expect(isPlausibleUsPhoneNumber("+1 330 990 6663")).toBe(true);
    expect(isPlausibleUsPhoneNumber("123-456-7890")).toBe(false);
    expect(isPlausibleUsPhoneNumber("000-000-0000")).toBe(false);
    expect(isPlausibleUsPhoneNumber("330-555-0100")).toBe(false);
  });

  it("does not accept the last four digits of a confirmation code", () => {
    const booking = reservation({ confirmationCode: "DI-2386235" });
    expect(matchesCheckInCode(booking, "DI-2386235")).toBe(true);
    expect(matchesCheckInCode(booking, "2386235")).toBe(true);
    expect(matchesCheckInCode(booking, "6235")).toBe(false);
  });

  it("requires the complete phone number for kiosk contact matching", () => {
    const booking = reservation({ guestPhone: "+13309906663" });
    expect(matchesCheckInPhone(booking, "3309906663")).toBe(true);
    expect(matchesCheckInPhone(booking, "6663")).toBe(false);
  });
});

describe("customer checkout validation", () => {
  it("recognizes GoTab phone rejections without hiding unrelated failures", () => {
    expect(
      isGoTabPhoneValidationError(
        new Error('GoTab REST 400: {"phoneNumber":"not a real number"}'),
      ),
    ).toBe(true);
    expect(
      isGoTabPhoneValidationError(new Error("GoTab REST 503: unavailable")),
    ).toBe(false);
  });
});
