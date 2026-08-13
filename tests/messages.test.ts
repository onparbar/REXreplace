import { describe, expect, it } from "vitest";
import {
  buildModifiedBookingSms,
  buildPaidBookingSms,
  buildRoomCodeSms,
} from "@/lib/sms/messages";
import { reservation } from "./support/reservation";

describe("customer messages", () => {
  it("keeps the paid confirmation focused on karaoke check-in and modification", () => {
    const message = buildPaidBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).toContain("check-in tablet there");
    expect(message).not.toContain("front desk");
    expect(message).toContain("non-refundable");
    expect(message).toContain("/modify?id=");
    expect(message).not.toContain("your karaoke code is");
  });

  it("sends a room code only after check-in", () => {
    const message = buildRoomCodeSms(reservation(), "A1B2", 41);
    expect(message).toContain("your karaoke code is A1B2");
    expect(message).toContain("Time: 41 min");
  });

  it("makes an updated confirmation replace the previous time", () => {
    const message = buildModifiedBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).not.toContain("front desk");
    expect(message).toContain("This replaces the time in your previous confirmation");
    expect(message).toContain("Change yours again here:");
  });
});
