import { describe, expect, it } from "vitest";
import {
  buildModifiedBookingSms,
  buildPaidBookingSms,
  buildRoomStartedSms,
} from "@/lib/sms/messages";
import { reservation } from "./support/reservation";

describe("customer messages", () => {
  it("keeps the paid confirmation focused on karaoke check-in and modification", () => {
    const message = buildPaidBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).toContain("check-in tablet there");
    expect(message).toContain("start only your reserved karaoke room");
    expect(message).toContain("No room code is needed");
    expect(message).not.toContain("front desk");
    expect(message).toContain("non-refundable");
    expect(message).toContain("at least 24 hours before your scheduled start time");
    expect(message).toContain("/modify?id=");
    expect(message).not.toContain("your karaoke code is");
  });

  it("confirms only the reserved room started after check-in", () => {
    const message = buildRoomStartedSms(reservation(), 41);
    expect(message).toContain("Disco Inferno is ready");
    expect(message).toContain("No room code is needed");
    expect(message).toContain("Time: 41 min");
  });

  it("makes an updated confirmation replace the previous time", () => {
    const message = buildModifiedBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).toContain("start only your reserved karaoke room");
    expect(message).not.toContain("front desk");
    expect(message).toContain("This replaces the time in your previous confirmation");
    expect(message).toContain("at least 24 hours before your scheduled start time");
    expect(message).toContain("Change your reservation again here:");
  });
});
