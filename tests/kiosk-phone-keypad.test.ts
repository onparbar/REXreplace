import { describe, expect, it } from "vitest";
import {
  formatKioskPhone,
  phoneDigits,
} from "../src/components/checkin/KioskPhoneKeypad";

describe("kiosk phone keypad", () => {
  it("formats partial and complete U.S. phone numbers", () => {
    expect(formatKioskPhone("3")).toBe("(3");
    expect(formatKioskPhone("330990")).toBe("(330) 990");
    expect(formatKioskPhone("3309906663")).toBe("(330) 990-6663");
  });

  it("normalizes punctuation and a leading country code", () => {
    expect(phoneDigits("+1 (330) 990-6663")).toBe("3309906663");
    expect(formatKioskPhone("330.990.6663")).toBe("(330) 990-6663");
  });

  it("never accepts more than ten local digits", () => {
    expect(phoneDigits("33099066631234")).toBe("3309906663");
  });
});
