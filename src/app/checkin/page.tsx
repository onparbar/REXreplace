"use client";

import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { useEffect, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BellRing,
  CalendarPlus2,
  ChevronLeft,
  Clock3,
  Play,
  RefreshCw,
} from "lucide-react";
import {
  formatKioskPhone,
  KioskPhoneKeypad,
  phoneDigits,
} from "@/components/checkin/KioskPhoneKeypad";
import { KioskWelcome } from "@/components/checkin/KioskWelcome";
import {
  KARAOKE_MAX_BOOKING_HOURS,
  VENUE_HOME_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
} from "@/lib/constants";
import { buildKioskReservationHref } from "@/lib/booking/kiosk-links";
import { createKioskStatusClient } from "@/lib/booking/kiosk-status-client";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { formatVenueTime, todayInVenue } from "@/lib/venue-time";
import {
  kioskWaitingLabel,
  readyKioskMatches,
  type KioskReservationMatch,
} from "@/lib/booking/checkin-shared";

type CheckInResult = {
  resourceName: string;
  guestName: string;
  roomStarted: boolean;
  durationMinutes: number;
  remainingMinutes: number;
  startsAt: string;
  endsAt: string;
  alreadyCheckedIn: boolean;
};

type LookupResult = {
  contact: string;
  matches: KioskReservationMatch[];
};

type ExtensionRoomOption = {
  resourceCode: string;
  resourceName: string;
  startsAt: string;
  startsAtLabel: string;
  durationMinutes: number;
  priceCents: number;
};

type ReservationAction = "choose" | "extend";

export default function KaraokeCheckInPage() {
  const router = useRouter();
  const [entryOpen, setEntryOpen] = useState(false);
  const [contact, setContact] = useState("");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [statusRefreshError, setStatusRefreshError] = useState<string | null>(null);
  const statusClientRef = useRef<ReturnType<typeof createKioskStatusClient> | null>(null);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [startingAll, setStartingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckInResult[] | null>(null);
  const [batchWarning, setBatchWarning] = useState<string | null>(null);
  const [helpBusy, setHelpBusy] = useState(false);
  const [helpSent, setHelpSent] = useState(false);
  const [cleaningAlertBusyId, setCleaningAlertBusyId] = useState<string | null>(
    null,
  );
  const [cleaningAlertSentIds, setCleaningAlertSentIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [reservationAction, setReservationAction] =
    useState<ReservationAction>("choose");
  const [extensionPhone, setExtensionPhone] = useState("");
  const [extensionHours, setExtensionHours] = useState(1);
  const [extensionRooms, setExtensionRooms] = useState<ExtensionRoomOption[]>([]);
  const [extensionAvailabilityChecked, setExtensionAvailabilityChecked] =
    useState(false);
  const [extensionBusy, setExtensionBusy] = useState(false);
  const [extensionCheckoutRoom, setExtensionCheckoutRoom] = useState<string | null>(null);
  const [extensionError, setExtensionError] = useState<string | null>(null);
  const [paymentNotice, setPaymentNotice] = useState<
    "complete" | "processing" | null
  >(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lookupStageRef = useRef<HTMLElement | null>(null);
  const resultStageRef = useRef<HTMLElement | null>(null);
  const extensionStageRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const initialContact = params.get("phone") ?? params.get("email") ?? "";
      setContact(formatKioskPhone(initialContact));
      const payment = params.get("payment");
      if (payment === "link-sent") {
        router.replace("/checkin/payment-link-sent");
        return;
      }
      if (initialContact || payment === "complete" || payment === "processing") setEntryOpen(true);
      setPaymentNotice(
        payment === "complete" || payment === "processing"
          ? payment
          : null,
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [router]);

  const lookupWaitActive = Boolean(
    lookup?.matches.some((match) => !match.canCheckIn),
  );
  const lookupStageOpen = lookup !== null;
  const resultStageOpen = result !== null;

  useEffect(() => {
    if (!lookupStageOpen && !resultStageOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const target = resultStageOpen
        ? resultStageRef.current
        : lookupStageRef.current;
      target?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "start",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [lookupStageOpen, resultStageOpen]);

  useEffect(() => {
    if (!extensionOpen) return;
    const frame = window.requestAnimationFrame(() => {
      extensionStageRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "start",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [extensionAvailabilityChecked, extensionOpen, reservationAction]);

  useEffect(() => {
    if (!lookup?.contact || !lookupWaitActive || resultStageOpen) return;
    const lookupContact = lookup.contact;
    const client = createKioskStatusClient(lookupContact, (nextLookup) => {
      const matches = nextLookup.matches;
      setLookup(nextLookup);
      setCleaningAlertSentIds((current) => {
        const dirtyIds = new Set(
          matches
            .filter((match) => match.needsCleaning)
            .map((match) => match.id),
        );
        const next = new Set(
          [...current].filter((reservationId) =>
            dirtyIds.has(reservationId),
          ),
        );
        return next.size === current.size ? current : next;
      });
    }, setStatusRefreshError);
    statusClientRef.current = client;
    const refresh = () => { void client.refresh(); };
    const resume = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(refresh, 12_000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", resume);
    return () => {
      client.dispose();
      if (statusClientRef.current === client) statusClientRef.current = null;
      window.clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [lookup?.contact, lookupWaitActive, resultStageOpen]);

  useEffect(() => {
    if (!lookupWaitActive) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [lookupWaitActive]);

  function bookNowHref() {
    const nextContact = lookup?.contact ?? contact.trim();
    return buildKioskReservationHref(nextContact, todayInVenue());
  }

  function beginExtension() {
    setReservationAction("extend");
    setExtensionAvailabilityChecked(false);
    if (!extensionPhone && phoneDigits(contact).length === 10) {
      setExtensionPhone(formatKioskPhone(contact));
    }
  }

  function closeReservationActions() {
    setExtensionOpen(false);
    setReservationAction("choose");
    setExtensionRooms([]);
    setExtensionAvailabilityChecked(false);
    setExtensionError(null);
  }

  function clearPaymentNotice() {
    setPaymentNotice(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("payment");
    url.searchParams.delete("phone");
    url.searchParams.delete("email");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!contact.includes("@") && phoneDigits(contact).length !== 10) {
      setError("Enter the full 10-digit phone number used for your booking.");
      return;
    }
    setLoading(true);
    clearPaymentNotice();
    setError(null);
    setResult(null);
    setBatchWarning(null);
    setLookup(null);
    setStatusRefreshError(null);

    const res = await fetch("/api/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "lookup", contact }),
    });
    const body = await res.json();
    setLoading(false);

    if (!res.ok) {
      setError(body.error ?? "Lookup failed");
      return;
    }

    setNowMs(Date.now());
    setLookup({
      contact: body.contact ?? contact.trim(),
      matches: body.matches ?? [],
    });
  }

  async function startRoom(reservationId: string) {
    setStartingId(reservationId);
    setError(null);

    const res = await fetch("/api/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "checkin",
        contact: lookup?.contact ?? contact,
        reservationId,
      }),
    });
    const body = await res.json();
    setStartingId(null);

    if (!res.ok) {
      setError(body.error ?? "Check-in failed");
      return;
    }

    setResult([body as CheckInResult]);
  }

  async function startAllRooms() {
    const matches = readyKioskMatches(lookup?.matches ?? []);
    if (matches.length < 2) return;

    setStartingAll(true);
    setError(null);
    setBatchWarning(null);
    try {
      const response = await fetch("/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "checkin_all",
          contact: lookup?.contact ?? contact,
        }),
      });
      const body = (await response.json()) as {
        error?: string;
        results?: CheckInResult[];
        failures?: { resourceName: string; error: string }[];
      };
      if (!response.ok) {
        setError(body.error ?? "The rooms could not be started");
        return;
      }
      const startedRooms = body.results ?? [];
      if (!startedRooms.length) {
        setError("The rooms could not be started. Please ask staff for help.");
        return;
      }
      if (body.failures?.length) {
        setBatchWarning(
          `${body.failures.map((failure) => failure.resourceName).join(", ")} still needs staff assistance.`,
        );
      }
      setResult(startedRooms);
    } catch {
      setError("The rooms could not be started. Please ask staff for help.");
    } finally {
      setStartingAll(false);
    }
  }

  function reset() {
    setEntryOpen(false);
    window.scrollTo({ top: 0, behavior: "auto" });
    setContact("");
    setLookup(null);
    setStatusRefreshError(null);
    setResult(null);
    setError(null);
    setStartingId(null);
    setStartingAll(false);
    setBatchWarning(null);
    setHelpSent(false);
    setCleaningAlertBusyId(null);
    setCleaningAlertSentIds(new Set());
    closeReservationActions();
    setExtensionPhone("");
    setExtensionAvailabilityChecked(false);
    clearPaymentNotice();
  }

  function goBack() {
    setError(null);
    setBatchWarning(null);
    if (reservationAction === "extend") {
      setReservationAction("choose");
      setExtensionRooms([]);
      setExtensionError(null);
      return;
    }
    if (extensionOpen) {
      closeReservationActions();
      return;
    }
    if (result) {
      reset();
      return;
    }
    if (lookup) {
      setLookup(null);
      setStartingId(null);
      setStartingAll(false);
      clearPaymentNotice();
      return;
    }
    reset();
  }

  async function requestHelp() {
    setHelpBusy(true);
    setError(null);
    const response = await fetch("/api/help-alerts", { method: "POST" });
    const body = (await response.json()) as { error?: string };
    setHelpBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not alert staff. Please visit the front desk.");
      return;
    }
    setHelpSent(true);
  }

  async function alertStaffForCleaning(match: KioskReservationMatch) {
    setCleaningAlertBusyId(match.id);
    setError(null);
    try {
      const response = await fetch("/api/room-cleaning-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservationId: match.id,
          contact: lookup?.contact ?? contact,
        }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "Could not alert staff about this room");
        return;
      }
      setCleaningAlertSentIds((current) => {
        const next = new Set(current);
        next.add(match.id);
        return next;
      });
    } catch {
      setError("Could not alert staff. Please try again.");
    } finally {
      setCleaningAlertBusyId(null);
    }
  }

  async function findExtensionRooms(event: React.FormEvent) {
    event.preventDefault();
    if (phoneDigits(extensionPhone).length !== 10) {
      setExtensionError("Enter the full 10-digit booking phone number.");
      return;
    }
    setExtensionBusy(true);
    setExtensionError(null);
    setExtensionRooms([]);
    setExtensionAvailabilityChecked(false);
    const response = await fetch("/api/checkin/extend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "options",
        phone: extensionPhone,
        durationMinutes: extensionHours * 60,
      }),
    });
    const body = (await response.json()) as {
      error?: string;
      rooms?: ExtensionRoomOption[];
    };
    setExtensionBusy(false);
    if (!response.ok) {
      setExtensionError(body.error ?? "Could not find extension options");
      return;
    }
    setExtensionAvailabilityChecked(true);
    setExtensionRooms(body.rooms ?? []);
  }

  async function sendExtensionCheckout(room: ExtensionRoomOption) {
    setExtensionCheckoutRoom(room.resourceCode);
    setExtensionError(null);
    const response = await fetch("/api/checkin/extend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "checkout",
        phone: extensionPhone,
        resourceCode: room.resourceCode,
        durationMinutes: extensionHours * 60,
      }),
    });
    const body = (await response.json()) as {
      error?: string;
      paymentLinkSent?: boolean;
    };
    setExtensionCheckoutRoom(null);
    if (!response.ok) {
      setExtensionError(body.error ?? "Could not create the payment link");
      return;
    }
    if (!body.paymentLinkSent) {
      setExtensionError(
        "The added time was held, but the payment text could not be sent. Please ask a staff member for help.",
      );
      return;
    }
    router.push("/checkin/payment-link-sent");
  }

  const primaryResult = result?.[0] ?? null;
  const readyMatches = readyKioskMatches(lookup?.matches ?? []);
  const initialKioskView = !lookup && !primaryResult && !extensionOpen;
  const focusedKioskStage = Boolean(lookup || primaryResult || extensionOpen);
  const waitingForCheckIn = Boolean(
    lookup?.matches.length &&
      readyMatches.length === 0 &&
      lookup.matches.some(
        (match) => !match.canCheckIn && !match.needsCleaning,
      ),
  );

  if (!entryOpen) {
    return <KioskWelcome mode="checkin" onContinue={() => {
      setEntryOpen(true);
      window.scrollTo({ top: 0, behavior: "auto" });
    }} />;
  }

  return (
    <div
      className={`checkin-page${initialKioskView ? " checkin-page-initial" : ""}${focusedKioskStage ? " checkin-page-stage-active" : ""}${waitingForCheckIn ? " checkin-page-waiting" : ""}`}
    >
        <button
          type="button"
          className="checkin-back"
          aria-label="Go back"
          onClick={goBack}
        >
          <ArrowLeft size={24} aria-hidden />
          Go back
        </button>
      <button
        type="button"
        className="checkin-refresh"
        aria-label="Refresh check-in"
        title="Refresh check-in"
        onClick={() => window.location.reload()}
      >
        <RefreshCw size={22} aria-hidden />
      </button>
      <header className="checkin-header">
        <a
          href={VENUE_HOME_URL}
          className="checkin-logo-link"
          aria-label="On Par home"
        >
          <Image
            src={VENUE_LOGO_URL}
            alt={VENUE_NAME}
            width={220}
            height={56}
            className="checkin-logo"
            priority
          />
        </a>
        <h1>Private karaoke <span className="checkin-heading-end">check-in</span></h1>
        <p>Enter the phone number used for your booking.</p>
      </header>

      {paymentNotice && (
        <div
          className={`checkin-payment-notice ${paymentNotice}`}
          role="status"
        >
          <strong>
            {paymentNotice === "complete"
              ? "Payment confirmed"
              : "Payment is syncing"}
          </strong>
          <span>
            {paymentNotice === "complete"
              ? "Enter your phone number below to find your booking."
              : "Wait a moment, then enter your phone number. Staff can help if it does not appear."}
          </span>
        </div>
      )}

      {!primaryResult ? (
        <>
          <form
            className={`checkin-form${lookup ? " is-hidden" : ""}`}
            onSubmit={handleLookup}
          >
            <KioskPhoneKeypad
              value={contact}
              onChange={(nextContact) => {
                setContact(nextContact);
                setError(null);
              }}
              disabled={loading}
              autoFocus
            />
            {error && <p className="form-error">{error}</p>}
            <button
              type="submit"
              className="customer-cta"
              disabled={
                loading ||
                (!contact.includes("@") && phoneDigits(contact).length !== 10)
              }
            >
              {loading ? "Looking..." : "Find my booking"}
            </button>
            <p className="checkin-note">
              Check in up to 5 minutes before your reservation. Enter your
              booking phone number, then tap Start my room. You will start only
              your reserved room, and it will end at the scheduled reservation
              end time. Staff can help at the desk if anything looks off.
            </p>
          </form>

          {lookup && (
            <section
              ref={lookupStageRef}
              className="checkin-matches checkin-stage"
              aria-live="polite"
            >
              {error && <p className="form-error checkin-lookup-error">{error}</p>}
              {statusRefreshError && (
                <div role="status" className="checkin-actions">
                  <p>{statusRefreshError}</p>
                  <button type="button" className="checkin-secondary" onClick={() => void statusClientRef.current?.refresh()}>
                    <RefreshCw size={20} aria-hidden /> Check room status
                  </button>
                </div>
              )}
              {lookup.matches.length > 0 ? (
                <>
                  <h2>
                    {lookup.matches.length === 1
                      ? "We found your booking"
                      : "Choose your booking"}
                  </h2>
                  {readyMatches.length > 1 && (
                    <button
                      type="button"
                      className="checkin-start-all"
                      disabled={startingAll || startingId !== null}
                      onClick={() => void startAllRooms()}
                    >
                      <Play size={22} fill="currentColor" aria-hidden />
                      <span>
                        <strong>
                          {startingAll
                            ? "Starting all rooms..."
                            : `Start all ${readyMatches.length} rooms`}
                        </strong>
                        <small>Start every ready room with this booking phone</small>
                      </span>
                    </button>
                  )}
                  <div className="checkin-match-list">
                    {lookup.matches.map((match) => (
                      <article key={match.id} className="checkin-match-card">
                        <div>
                          <p className="checkin-guest">{match.guestName}</p>
                          <h3>{match.resourceName}</h3>
                          <p className="checkin-match-time">
                            {format(parseISO(match.startsAt), "EEE MMM d")} -{" "}
                            {formatTimeRange(match.startsAt, match.endsAt)}
                          </p>
                        </div>
                        {(match.canCheckIn || match.needsCleaning) && (
                          <p className="checkin-match-status">
                            {match.reason}
                          </p>
                        )}
                        {match.needsCleaning ? (
                          <button
                            type="button"
                            className="checkin-cleaning-alert"
                            disabled={
                              cleaningAlertBusyId !== null ||
                              cleaningAlertSentIds.has(match.id)
                            }
                            onClick={() => alertStaffForCleaning(match)}
                          >
                            <BellRing size={19} aria-hidden />
                            {cleaningAlertSentIds.has(match.id)
                              ? "Staff alerted - please wait"
                              : cleaningAlertBusyId === match.id
                                ? "Alerting staff..."
                                : "Room needs cleaned - alert staff"}
                          </button>
                        ) : match.canCheckIn ? (
                          <button
                            type="button"
                            className="customer-cta"
                            disabled={
                              !match.canCheckIn ||
                              startingId !== null ||
                              startingAll
                            }
                            onClick={() => startRoom(match.id)}
                          >
                            {startingId === match.id
                              ? "Starting my room..."
                              : "Start my room"}
                          </button>
                        ) : (
                          <div className="checkin-waiting-state">
                            <p className="checkin-waiting-label">
                              Room not ready yet
                            </p>
                            <div
                              className="checkin-waiting-cta"
                              role="status"
                              aria-live="polite"
                            >
                              <Clock3 size={28} aria-hidden />
                              <span>{kioskWaitingLabel(match, nowMs)}</span>
                            </div>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </>
              ) : (
                <div className="checkin-empty">
                  <h2>No current karaoke booking found</h2>
                  <p>
                    Book a room here at the desk. Paid reservations appear here
                    when they are ready to start.
                  </p>
                </div>
              )}

              <div className="checkin-actions">
                <button
                  type="button"
                  className="checkin-secondary"
                  onClick={() => {
                    setLookup(null);
                    setContact("");
                    setError(null);
                    clearPaymentNotice();
                  }}
                >
                  Use another number
                </button>
              </div>
            </section>
          )}
        </>
      ) : (
        <section
          ref={resultStageRef}
          className="checkin-success checkin-stage"
        >
          <p className="checkin-guest">Hi {primaryResult.guestName}</p>
          <h2>
            {result && result.length > 1
              ? "Your rooms are started"
              : primaryResult.resourceName}
          </h2>
          {result && result.length > 1 ? (
            <div className="checkin-started-room-list">
              {result.map((room) => (
                <div key={`${room.resourceName}-${room.startsAt}`}>
                  <strong>{room.resourceName}</strong>
                  <span>
                    {formatTimeRange(room.startsAt, room.endsAt)} - ends at{" "}
                    {formatVenueTime(room.endsAt)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="checkin-remaining">
              Reservation: {formatTimeRange(primaryResult.startsAt, primaryResult.endsAt)}
            </p>
          )}
          <div className="checkin-code-display" aria-label="Room started">
            {result && result.length > 1
              ? `${result.length} rooms started`
              : "Room started"}
          </div>
          <p className="checkin-instruction">
            {result && result.length > 1 ? (
              <>
                All ready rooms were started together. Each room will end at its
                scheduled reservation time.
                {result.every((room) => room.alreadyCheckedIn)
                  ? " These rooms were already running."
                  : " Start confirmations were sent to your booking phone."}
              </>
            ) : (
              <>
                Go to <strong>{primaryResult.resourceName}</strong>. You started
                your reserved room, and it will end at{" "}
                {formatVenueTime(primaryResult.endsAt)}.
                {primaryResult.alreadyCheckedIn
                  ? " This room was already running for your reservation."
                  : " We also texted the start confirmation to your phone."}
              </>
            )}
          </p>
          {batchWarning && (
            <p className="form-error checkin-batch-warning">{batchWarning}</p>
          )}
          <button type="button" className="customer-cta" onClick={reset}>
            Check in another guest
          </button>
        </section>
      )}

      <section className="checkin-help">
        <p>Having trouble with check-in?</p>
        <button
          type="button"
          disabled={helpBusy || helpSent}
          onClick={requestHelp}
        >
          <BellRing size={18} />
          {helpSent
            ? "Staff have been alerted"
            : helpBusy
              ? "Alerting staff..."
              : "Need help? Call a staff member"}
        </button>
      </section>

      <section
        ref={extensionStageRef}
        className="checkin-extension checkin-stage"
      >
        {!extensionOpen ? (
          <button
            type="button"
            className="checkin-extension-trigger"
            onClick={() => {
              setExtensionOpen(true);
              setReservationAction("choose");
            }}
          >
            <CalendarPlus2 size={20} />
            Create a new reservation or add more time
          </button>
        ) : (
          <div className="checkin-extension-panel">
            {reservationAction === "choose" ? (
              <>
                <div className="checkin-extension-heading">
                  <CalendarPlus2 size={22} />
                  <div>
                    <h2>What would you like to do?</h2>
                    <p>
                      Payment links are sent to the phone used for the booking.
                    </p>
                  </div>
                </div>
                <div className="checkin-reservation-options">
                  <button type="button" onClick={beginExtension}>
                    <Clock3 size={22} />
                    <span>
                      <strong>Add more time</strong>
                      <small>Continue a recent karaoke booking</small>
                    </span>
                  </button>
                  <a href={bookNowHref()}>
                    <CalendarPlus2 size={22} />
                    <span>
                      <strong>Create a new reservation</strong>
                      <small>Choose a room, date, and full hours</small>
                    </span>
                  </a>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="checkin-extension-back"
                  onClick={() => {
                    setReservationAction("choose");
                    setExtensionRooms([]);
                    setExtensionError(null);
                  }}
                >
                  <ChevronLeft size={18} />
                  Back to choices
                </button>
                <div className="checkin-extension-heading">
                  <Clock3 size={22} />
                  <div>
                    <h2>Add more karaoke time</h2>
                    <p>
                      Choose extra time for your current room (3 hours maximum in total), then pay
                      from the GoTab link texted to your phone.
                    </p>
                  </div>
                </div>

                <>
                  <form
                    className="checkin-extension-form"
                    onSubmit={findExtensionRooms}
                  >
                    <KioskPhoneKeypad
                      value={extensionPhone}
                      onChange={(nextPhone) => {
                        setExtensionPhone(nextPhone);
                        setExtensionRooms([]);
                        setExtensionAvailabilityChecked(false);
                        setExtensionError(null);
                      }}
                      label="Booking phone number"
                      disabled={extensionBusy}
                      compact
                      autoFocus
                    />
                    <label>
                      Extra time
                      <select
                        value={extensionHours}
                        onChange={(event) => {
                          setExtensionHours(Number(event.target.value));
                          setExtensionRooms([]);
                          setExtensionAvailabilityChecked(false);
                        }}
                      >
                        {Array.from(
                          { length: KARAOKE_MAX_BOOKING_HOURS },
                          (_, index) => index + 1,
                        ).map((hours) => (
                          <option value={hours} key={hours}>
                            {hours} hour{hours === 1 ? "" : "s"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="submit"
                      className="customer-cta"
                      disabled={
                        extensionBusy ||
                        phoneDigits(extensionPhone).length !== 10
                      }
                    >
                      {extensionBusy
                        ? "Checking rooms..."
                        : "Check my current room"}
                    </button>
                  </form>

                  {extensionRooms.length > 0 ? (
                    <div className="checkin-extension-rooms">
                      <p>
                        Your room is available for {extensionHours} hour
                        {extensionHours === 1 ? "" : "s"}. Select the room below
                        to receive the payment link.
                      </p>
                      {extensionRooms.map((room) => (
                        <button
                          type="button"
                          key={room.resourceCode}
                          disabled={extensionCheckoutRoom !== null}
                          onClick={() => sendExtensionCheckout(room)}
                        >
                          <span>
                            <strong>{room.resourceName}</strong>
                            <small>
                              {extensionHours} hour
                              {extensionHours === 1 ? "" : "s"}
                            </small>
                          </span>
                          <span>
                            <strong>{formatMoney(room.priceCents)}</strong>
                            <small>
                              {extensionCheckoutRoom === room.resourceCode
                                ? "Sending..."
                                : "Text payment link"}
                            </small>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : extensionAvailabilityChecked && !extensionBusy ? (
                    <p className="checkin-extension-empty">
                      Your current room cannot fit that full extension before
                      the next booking and {ROOM_CLEANING_MINUTES}-minute reset.
                    </p>
                  ) : null}
                </>

                {extensionError && (
                  <p className="form-error">{extensionError}</p>
                )}
              </>
            )}

            <button
              type="button"
              className="checkin-extension-close"
              onClick={closeReservationActions}
            >
              Close
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
