import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kioskModeForRoute, watchKioskInactivity } from "@/lib/booking/kiosk-inactivity";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-08T18:00:00Z")); });
afterEach(() => vi.useRealTimers());

describe("buy kiosk inactivity", () => {
  it("expires at 60 seconds, once only", () => {
    const idle = vi.fn();
    const stop = watchKioskInactivity(new EventTarget(), new EventTarget(), idle);
    vi.advanceTimersByTime(59_999);
    expect(idle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(idle).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(idle).toHaveBeenCalledTimes(1);
    stop();
  });

  it.each(["pointerdown", "pointermove", "touchstart", "keydown", "input", "scroll", "wheel"])("extends the deadline for %s activity", event => {
    const target = new EventTarget();
    const idle = vi.fn();
    const stop = watchKioskInactivity(target, new EventTarget(), idle);
    vi.advanceTimersByTime(50_000);
    target.dispatchEvent(new Event(event));
    vi.advanceTimersByTime(59_999);
    expect(idle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(idle).toHaveBeenCalledOnce();
    stop();
  });

  it("does not treat refreshes, focus, or visibility changes as guest activity", () => {
    const target = new EventTarget();
    const page = new EventTarget();
    const idle = vi.fn();
    const stop = watchKioskInactivity(target, page, idle);
    vi.advanceTimersByTime(50_000);
    target.dispatchEvent(new Event("online"));
    target.dispatchEvent(new Event("focus"));
    page.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(10_000);
    expect(idle).toHaveBeenCalledOnce();
    stop();
  });

  it("expires after a suspended device wakes instead of extending stale guest state", () => {
    const target = new EventTarget();
    const page = new EventTarget();
    const idle = vi.fn();
    const stop = watchKioskInactivity(target, page, idle);
    vi.setSystemTime(Date.now() + 65_000);
    page.dispatchEvent(new Event("visibilitychange"));
    expect(idle).toHaveBeenCalledOnce();
    target.dispatchEvent(new Event("pointerdown"));
    expect(idle).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stops the timer when leaving the buy flow", () => {
    const target = new EventTarget();
    const idle = vi.fn();
    const stop = watchKioskInactivity(target, new EventTarget(), idle);
    stop();
    target.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(120_000);
    expect(idle).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("kiosk route boundaries", () => {
  it.each([
    ["/buy", null, "buy"], ["/buy/rooms", null, "buy"],
    ["/", "buy", "buy"], ["/book", "buy", "buy"],
    ["/checkin/payment-link-sent", "buy", "buy"],
    ["/checkin", null, "checkin"], ["/checkin", "buy", "checkin"],
    ["/checkin/payment-link-sent", null, "checkin"], ["/", "checkin", "checkin"],
    ["/", null, null], ["/staff", "buy", null], ["/admin", null, null],
    ["/modify", "buy", null], ["/payment-confirmed", null, null],
  ])("maps %s with source %s to %s", (pathname, source, mode) => {
    expect(kioskModeForRoute(pathname!, source)).toBe(mode);
  });
});
