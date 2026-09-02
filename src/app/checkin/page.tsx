"use client";

import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import Image from "next/image";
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
import {
  KARAOKE_MAX_BOOKING_HOURS,
  VENUE_HOME_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
} from "@/lib/constants";
import { buildKioskReservationHref } from "@/lib/booking/kiosk-links";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { formatVenueTime, todayInVenue } from "@/lib/venue-time";
import {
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
  const [contact, setContact] = useState("");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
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
  const [extensionSuccess, setExtensionSuccess] = useState<string | null>(null);
  const [paymentNotice, setPaymentNotice] = useState<
    "complete" | "processing" | "link-sent" | null
  >(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const initialContact = params.get("phone") ?? params.get("email") ?? "";
      setContact(formatKioskPhone(initialContact));
      const payment = params.get("payment");
      setPaymentNotice(
        payment === "complete" ||
          payment === "processing" ||
          payment === "link-sent"
          ? payment
          : null,
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const cleaningWaitActive = Boolean(
    lookup?.matches.some((match) => match.needsCleaning),
  );

  useEffect(() => {
    if (!lookup?.contact || !cleaningWaitActive) return;
    const lookupContact = lookup.contact;
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch("/api/checkin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "lookup", contact: lookupContact }),
        });
        if (!active || !response.ok) return;
        const body = (await response.json()) as {
          contact?: string;
          matches?: KioskReservationMatch[];
        };
        const matches = body.matches ?? [];
        setLookup({
          contact: body.contact ?? lookupContact,
          matches,
        });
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
      } catch {
        // Keep the current room status visible until connectivity returns.
      }
    };
    const timer = window.setInterval(() => void refresh(), 12_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [cleaningWaitActive, lookup?.contact]);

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
    setExtensionSuccess(null);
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
    setContact("");
    setLookup(null);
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
      setExtensionSuccess(null);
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
    setExtensionSuccess(null);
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
      resourceName?: string;
    };
    setExtensionCheckoutRoom(null);
    if (!response.ok) {
      setExtensionError(body.error ?? "Could not create the payment link");
      return;
    }
    setExtensionRooms([]);
    setExtensionSuccess(
      body.paymentLinkSent
        ? `We texted the GoTab payment link for ${body.resourceName ?? room.resourceName}. Pay on your phone and the added time will go directly onto your current room.`
        : "The reservation was created, but the text could not be sent. Please ask a staff member for help.",
    );
  }

  const primaryResult = result?.[0] ?? null;
  const readyMatches = readyKioskMatches(lookup?.matches ?? []);
  const initialKioskView = !lookup && !primaryResult && !extensionOpen;

  return (
    <div
      className={`checkin-page${initialKioskView ? " checkin-page-initial" : ""}`}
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
        <h1>Private karaoke check-in</h1>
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
              : paymentNotice === "link-sent"
                ? "Payment link sent to your phone"
                : "Payment is syncing"}
          </strong>
          <span>
            {paymentNotice === "complete"
              ? "Enter your phone number below to find your booking."
              : paymentNotice === "link-sent"
                ? "Open the GoTab text and pay on your phone. Then enter that same phone number here."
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
            <section className="checkin-matches" aria-live="polite">
              {error && <p className="form-error checkin-lookup-error">{error}</p>}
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
                        <p className="checkin-match-status">
                          {match.reason} - {match.durationMinutes} min booked
                        </p>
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
                        ) : (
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
                              : match.canCheckIn
                                ? "Start my room"
                                : "Not ready yet"}
                          </button>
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
                <a
                  className="customer-cta checkin-link-button"
                  href={bookNowHref()}
                >
                  Book a karaoke room
                </a>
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
        <section className="checkin-success">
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

      <section className="checkin-extension">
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
                    setExtensionSuccess(null);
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
                      Choose one to six hours for your current room, then pay
                      from the GoTab link texted to your phone.
                    </p>
                  </div>
                </div>

                {extensionSuccess ? (
                  <div className="checkin-extension-success">
                    <p>{extensionSuccess}</p>
                    <button
                      type="button"
                      className="checkin-secondary"
                      onClick={() => {
                        setExtensionSuccess(null);
                        setExtensionPhone("");
                      }}
                    >
                      Add time for another guest
                    </button>
                  </div>
                ) : (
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
                          {extensionHours === 1 ? "" : "s"}. Select the room
                          below to receive the payment link.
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
                        the next booking and 20-minute reset.
                      </p>
                    ) : null}
                  </>
                )}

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
