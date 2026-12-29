"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

const mobileQuery = "(max-width: 768px)";
function subscribe(onChange: () => void) {
  const media = window.matchMedia(mobileQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useMobileStaffView() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(mobileQuery).matches, () => false);
}

export function useStaffDetailSheet(
  panelRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  blocked = false,
) {
  const mobile = useMobileStaffView();
  const closeRef = useRef(onClose);
  const blockedRef = useRef(blocked);
  useEffect(() => { closeRef.current = onClose; blockedRef.current = blocked; }, [onClose, blocked]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    if (mobile) {
      document.body.style.overflow = "hidden";
      panelRef.current?.querySelector<HTMLButtonElement>(".panel-header button, .staff-modal-header button")?.focus({ preventScroll: true });
    }
    const nestedDialogOpen = () => Array.from(document.querySelectorAll(".staff-modal-backdrop, .branded-calendar-popover")).some((dialog) => dialog !== panelRef.current?.closest(".staff-modal-backdrop"));
    const closeOnOutside = (event: PointerEvent) => {
      if (blockedRef.current || nestedDialogOpen()) return;
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) closeRef.current();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (nestedDialogOpen()) return;
      if (event.key === "Escape" && !blockedRef.current) {
        event.preventDefault();
        closeRef.current();
      }
      if (!mobile || event.key !== "Tab") return;
      const controls = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], summary, [tabindex="0"]',
      ) ?? []).filter((element) => element.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", keyDown);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", keyDown);
      if (mobile) {
        document.body.style.overflow = previousOverflow;
        if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      }
    };
  }, [mobile, open, panelRef]);
  return mobile;
}
