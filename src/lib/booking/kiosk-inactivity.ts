export type KioskMode = "buy" | "checkin";
export const KIOSK_IDLE_TIMEOUT_MS = 60_000;

export function kioskModeForRoute(pathname: string, source: string | null): KioskMode | null {
  if (pathname === "/buy" || pathname.startsWith("/buy/")) return "buy";
  if (pathname === "/checkin/payment-link-sent" && source === "buy") return "buy";
  if (pathname === "/checkin" || pathname.startsWith("/checkin/")) return "checkin";
  if ((pathname === "/" || pathname === "/book") && (source === "buy" || source === "checkin")) return source;
  return null;
}

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "touchstart", "keydown", "input", "scroll", "wheel"];

export function watchKioskInactivity(
  target: EventTarget,
  page: EventTarget,
  onIdle: () => void,
  timeoutMs = KIOSK_IDLE_TIMEOUT_MS,
) {
  let lastActivity = Date.now();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;

  function stop() {
    stopped = true;
    clearTimeout(timer);
    for (const event of ACTIVITY_EVENTS) target.removeEventListener(event, activity, true);
    target.removeEventListener("focus", check);
    page.removeEventListener("visibilitychange", check);
  }

  function check() {
    if (stopped) return;
    clearTimeout(timer);
    const remaining = timeoutMs - (Date.now() - lastActivity);
    if (remaining <= 0) {
      stop();
      onIdle();
    } else {
      timer = setTimeout(check, remaining);
    }
  }

  function activity() {
    if (stopped) return;
    // A suspended kiosk must expire before accepting a new guest's first touch.
    if (Date.now() - lastActivity >= timeoutMs) check();
    else lastActivity = Date.now();
  }

  for (const event of ACTIVITY_EVENTS) target.addEventListener(event, activity, { capture: true, passive: true });
  target.addEventListener("focus", check);
  page.addEventListener("visibilitychange", check);
  timer = setTimeout(check, timeoutMs);
  return stop;
}
