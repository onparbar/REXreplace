"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  Clock3,
  Music2,
  Sparkles,
  Users,
} from "lucide-react";
import Image from "next/image";
import { customerImageLoader } from "@/lib/customer-image-loader";
import { useRouter, useSearchParams } from "next/navigation";
import {
  VENUE_ABOUT,
  VENUE_ABOUT_NOTE,
  VENUE_HOME_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
  resourcePublicName,
  type ResourceDef,
} from "@/lib/constants";
import { PUBLIC_BOOKING_RESOURCES as RESOURCES, PUBLIC_VIP_BOOKING_ENABLED } from "@/lib/public-booking";
import { CustomerRoomDetails } from "@/components/book/CustomerRoomDetails";
import { CustomerDatePicker } from "@/components/book/CustomerDatePicker";
import { RoomCelebration } from "@/components/book/RoomCelebration";
import {
  displayBookingTotalCents,
  bookingSavingsCents,
} from "@/lib/pricing";
import {
  cloneVenuePricingConfig,
  DEFAULT_VENUE_PRICING,
  PARTY_ROOM_PREVIEW_PRICING,
  isLocalPartyPricingPreview,
  type VenuePricingConfig,
} from "@/lib/pricing-config";
import { formatMoney } from "@/lib/format";
import {
  CUSTOMER_PHONE_ERROR,
  isPlausibleUsPhoneNumber,
} from "@/lib/phone";
import type { VipPackageRequest } from "@/lib/vip-package";
import type { PartyRoomAddons } from "@/lib/party-room-package";
import { cn } from "@/lib/utils";
import { todayInVenue } from "@/lib/venue-time";

type TypeFilter = "all" | "karaoke" | "vip";
type Step = "packages" | "details";
type OceanMermaidState = "waiting" | "swimming" | "finished";

function hashToFilter(hash: string): TypeFilter {
  const h = decodeURIComponent(hash.replace(/^#/, "")).toLowerCase();
  if (h.includes("karaoke")) return "karaoke";
  if (h.includes("vip") && PUBLIC_VIP_BOOKING_ENABLED) return "vip";
  return "all";
}

function filterToHash(filter: TypeFilter): string {
  if (filter === "karaoke") return "#Karaoke%20Rooms";
  if (filter === "vip") return "#VIP%20Rooms";
  return "";
}

export function CustomerBookingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialDate =
    searchParams.get("date") ?? todayInVenue();
  const initialRoom = searchParams.get("room") ?? "";
  const initialResource = RESOURCES.find((r) => r.code === initialRoom) ?? null;
  const requestedInitialGuests = Math.max(
    1,
    Number(searchParams.get("guests")) || 1,
  );
  const initialGuests = initialResource?.capacityMax ?? requestedInitialGuests;
  const initialEmail =
    searchParams.get("email") ?? searchParams.get("guestEmail") ?? "";
  const initialPhone = searchParams.get("phone") ?? "";
  const isBuyKioskBooking = searchParams.get("source") === "buy";
  const isKioskBooking = isBuyKioskBooking || searchParams.get("source") === "checkin";
  const kioskHomeHref = isBuyKioskBooking ? "/buy/rooms" : "/checkin";

  const [step, setStep] = useState<Step>(initialResource ? "details" : "packages");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(() =>
    isKioskBooking
      ? "karaoke"
      : typeof window === "undefined"
        ? "all"
        : hashToFilter(window.location.hash),
  );
  const [date, setDate] = useState(initialDate);
  const [guests, setGuests] = useState(initialGuests);
  const [selectedResource, setSelectedResource] = useState<ResourceDef | null>(
    initialResource,
  );
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState(initialEmail);
  const [guestPhone, setGuestPhone] = useState(initialPhone);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBookingPolicy, setShowBookingPolicy] = useState(false);
  const [pricing, setPricing] = useState<VenuePricingConfig>(() =>
    cloneVenuePricingConfig(isLocalPartyPricingPreview() ? PARTY_ROOM_PREVIEW_PRICING : DEFAULT_VENUE_PRICING),
  );
  const [roomCelebration, setRoomCelebration] = useState<{
    key: number;
    roomCode: string | null;
  }>({ key: 0, roomCode: null });
  const [oceanMermaidState, setOceanMermaidState] =
    useState<OceanMermaidState>("waiting");
  const oceanRoomImageRef = useRef<HTMLDivElement | null>(null);
  const roomOpenedFromCatalogRef = useRef(false);

  const syncUrl = useCallback(
    (
      patch: { date?: string; guests?: number; room?: string | null },
      historyMode: "push" | "replace" = "replace",
    ) => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      if (patch.date !== undefined || patch.room !== undefined) {
        params.delete("startsAt");
        params.delete("quick");
      }
      params.set("venue", params.get("venue") ?? "On Par Bar");
      if (patch.date !== undefined) params.set("date", patch.date);
      if (patch.guests !== undefined)
        params.set("guests", String(patch.guests));
      if (patch.room !== undefined) {
        if (patch.room) params.set("room", patch.room);
        else params.delete("room");
      }
      const url = `/?${params.toString()}${window.location.hash}`;
      if (historyMode === "push") {
        window.history.pushState(null, "", url);
      } else {
        window.history.replaceState(null, "", url);
      }
    },
    [],
  );

  const handleDateChange = useCallback(
    (next: string) => {
      setDate(next);
      syncUrl({ date: next });
    },
    [syncUrl],
  );

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/pricing", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as { config?: VenuePricingConfig };
      })
      .then((body) => {
        if (!cancelled && body?.config) setPricing(body.config);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function onHashChange() {
      setTypeFilter(hashToFilter(window.location.hash));
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    function syncFromBrowserHistory() {
      const params = new URLSearchParams(window.location.search);
      const roomCode = params.get("room") ?? "";
      const nextResource =
        RESOURCES.find((room) => room.code === roomCode) ?? null;
      const requestedGuests = Math.max(
        1,
        Number(params.get("guests")) || 1,
      );

      setDate(params.get("date") ?? todayInVenue());
      setGuests(
        nextResource
          ? Math.min(requestedGuests, nextResource.capacityMax)
          : requestedGuests,
      );
      setSelectedResource(nextResource);
      setStep(nextResource ? "details" : "packages");
      if (!nextResource) roomOpenedFromCatalogRef.current = false;
    }

    window.addEventListener("popstate", syncFromBrowserHistory);
    return () => window.removeEventListener("popstate", syncFromBrowserHistory);
  }, []);

  useEffect(() => {
    if (
      step !== "packages" ||
      oceanMermaidState !== "waiting" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const oceanRoomImage = oceanRoomImageRef.current;
    if (!oceanRoomImage) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setOceanMermaidState("swimming");
      },
      { threshold: 0.55 },
    );

    observer.observe(oceanRoomImage);
    return () => observer.disconnect();
  }, [oceanMermaidState, step, typeFilter]);

  const rooms = useMemo(() => {
    return RESOURCES.filter((r) => {
      if (typeFilter === "all") return true;
      return r.bookingType === typeFilter;
    });
  }, [typeFilter]);

  const karaokeRoomCount = RESOURCES.filter(
    (room) => room.bookingType === "karaoke",
  ).length;
  const vipSectionCount = RESOURCES.filter(
    (room) => room.bookingType === "vip",
  ).length;
  const roomGroups = [
    {
      key: "karaoke",
      eyebrow: "Take the mic",
      label: "party rooms with karaoke",
      rooms: rooms.filter((room) => room.bookingType === "karaoke"),
    },
    {
      key: "vip",
      eyebrow: "Turn it up",
      label: "VIP sections",
      rooms: rooms.filter((room) => room.bookingType === "vip"),
    },
  ].filter((group) => group.rooms.length > 0);

  const catalogHeading =
    typeFilter === "all" && vipSectionCount > 0
      ? `${karaokeRoomCount} karaoke rooms + ${vipSectionCount} VIP sections ready for your main character moment`
      : typeFilter !== "vip"
        ? `${karaokeRoomCount} karaoke rooms ready for your main character moment`
        : `${vipSectionCount} VIP sections ready for your main character moment`;

  function setCategory(filter: TypeFilter) {
    setTypeFilter(filter);
    const hash = filterToHash(filter);
    if (typeof window !== "undefined") {
      const url = `${window.location.pathname}${window.location.search}${hash}`;
      window.history.replaceState(null, "", url);
    }
  }

  function selectRoom(room: ResourceDef) {
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
    roomOpenedFromCatalogRef.current = true;
    setSelectedResource(room);
    setGuests(room.capacityMax);
    setStep("details");
    setError(null);
    if (room.bookingType === "karaoke") {
      setRoomCelebration((current) => ({
        key: current.key + 1,
        roomCode: room.code,
      }));
    }
    syncUrl({ room: room.code, guests: room.capacityMax }, "push");
    window.requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  }

  function backToPackages() {
    if (
      typeof window !== "undefined" &&
      roomOpenedFromCatalogRef.current
    ) {
      roomOpenedFromCatalogRef.current = false;
      setError(null);
      window.history.back();
      return;
    }
    setStep("packages");
    setSelectedResource(null);
    setError(null);
    syncUrl({ room: null });
  }

  async function submitBooking(payload: {
    startsAt: string;
    durationMinutes: number;
    vipPackage: VipPackageRequest | null;
    partyRoomAddons: PartyRoomAddons | null;
  }) {
    if (!selectedResource || !guestName.trim()) {
      setError("Please enter your name");
      return;
    }
    if (!guestEmail.trim()) {
      setError("Email is required for your confirmation");
      return;
    }
    if (!guestPhone.trim()) {
      setError("Phone is required for payment");
      return;
    }
    if (!isPlausibleUsPhoneNumber(guestPhone)) {
      setError(CUSTOMER_PHONE_ERROR);
      return;
    }

    setSubmitting(true);
    setError(null);

    const res = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resourceCode: selectedResource.code,
        guestName: guestName.trim(),
        guestEmail: guestEmail.trim(),
        guestPhone: guestPhone.trim(),
        partySize: guests,
        startsAt: payload.startsAt,
        durationMinutes: payload.durationMinutes,
        vipPackage: payload.vipPackage,
        partyRoomAddons: payload.partyRoomAddons,
        checkout: true,
        sendPaymentLinkSms: isKioskBooking,
      }),
    });

    const body = await res.json();
    setSubmitting(false);

    if (!res.ok) {
      setError(body.error ?? "Booking failed");
      return;
    }

    if (body.payUrl) {
      if (isKioskBooking) {
        if (body.smsSent) {
          router.push(isBuyKioskBooking ? "/checkin/payment-link-sent?source=buy" : "/checkin/payment-link-sent");
        } else {
          setError(
            "The reservation was held, but the payment text could not be sent. Please ask a staff member for help.",
          );
        }
        return;
      }
      window.location.href = body.payUrl;
      return;
    }

    setError(
      "Booking created but no payment link was returned. Please try again or call us.",
    );
  }

  return (
    <div
      className={cn(
        "customer-shell",
        isKioskBooking && "customer-shell-kiosk-booking",
        step === "details" &&
          selectedResource?.bookingType === "vip" &&
          "customer-shell-vip-details",
        step === "details" &&
          selectedResource?.bookingType === "karaoke" &&
          "customer-shell-karaoke-details",
        step === "details" &&
          selectedResource?.bookingType === "karaoke" &&
          `customer-shell-room-${selectedResource.code.toLowerCase()}`,
      )}
    >
      <RoomCelebration
        burstKey={roomCelebration.key}
        roomCode={roomCelebration.roomCode}
      />
      {isKioskBooking && (
        <button
          type="button"
          className="checkin-back kiosk-booking-back"
          onClick={() => {
            if (step === "details") {
              if (isBuyKioskBooking && !roomOpenedFromCatalogRef.current) {
                router.push("/buy/rooms");
                return;
              }
              backToPackages();
              return;
            }
            router.push(kioskHomeHref);
          }}
        >
          <ChevronLeft size={24} aria-hidden />
          Go back
        </button>
      )}
      <header
        className={cn(
          "customer-topbar",
          step === "packages" && "over-hero",
          step === "details" &&
            selectedResource?.bookingType === "vip" &&
            "vip-detail",
          step === "details" &&
            selectedResource?.bookingType === "karaoke" &&
            "karaoke-detail",
        )}
      >
        {isKioskBooking ? (
          <span className="customer-topbar-spacer" />
        ) : step === "details" ? (
          <button
            type="button"
            className="customer-icon-btn"
            onClick={backToPackages}
            aria-label="Back"
          >
            <ChevronLeft size={22} />
          </button>
        ) : (
          <span className="customer-topbar-spacer" />
        )}
        <a
          href={isKioskBooking ? kioskHomeHref : VENUE_HOME_URL}
          className="customer-logo"
          aria-label={
            isKioskBooking ? (isBuyKioskBooking ? "Back to buy a karaoke room" : "Back to karaoke check-in") : "On Par home"
          }
        >
          <Image
            src={VENUE_LOGO_URL}
            alt={VENUE_NAME}
            width={260}
            height={52}
            className="customer-logo-img"
            loading="eager"
          />
        </a>
        <span className="customer-topbar-spacer" aria-hidden="true" />
      </header>

      {step === "packages" && (
        <>
          <section className="customer-hero" aria-labelledby="booking-hero-title">
            <Image
              src="/images/customer-karaoke-hero.jpg"
              loader={customerImageLoader}
              alt="A lively neon-lit night out with friends"
              fill
              sizes="100vw"
              className="customer-hero-image"
              preload
            />
            <div className="customer-hero-shade" />
            <div className="customer-hero-content">
              <p className="customer-eyebrow">
                <Sparkles size={16} /> On Par Entertainment
              </p>
              <h1 id="booking-hero-title">
                {PUBLIC_VIP_BOOKING_ENABLED ? "Party rooms with karaoke + VIP sections." : "Party rooms with karaoke."}
              </h1>
              <p className="customer-hero-lead">
                Your crew. Your songs. Zero strangers.
              </p>
            </div>
          </section>

          <main className="customer-shell-main" id="customer-booking">
            <div className="customer-booking-intro">
              <div>
                <p className="customer-eyebrow">Book your space</p>
                <h2>Pick the vibe. We’ll hold the mic.</h2>
              </div>
              <p>
                Select a date, compare {PUBLIC_VIP_BOOKING_ENABLED ? "karaoke rooms and VIP sections" : "karaoke rooms"}, and lock
                in your reservation in just a few steps.
              </p>
            </div>

            <>
                <section className="customer-booking-controls" aria-label="Booking filters">
                  <div className="customer-date-block">
                    <p className="customer-control-label">When are you coming?</p>
                    <CustomerDatePicker
                      date={date}
                      onChange={(nextDate) => {
                        setDate(nextDate);
                        syncUrl({ date: nextDate });
                      }}
                    />
                  </div>

                  <div className="customer-filter-block">
                    <p className="customer-control-label">What are you booking?</p>
                    <div className="customer-filters">
                      {(
                        [
                          ["all", "All spaces"],
                          ["karaoke", "Karaoke"],
                          ["vip", "VIP sections"],
                        ] as const
                      ).filter(([key]) => key !== "vip" || PUBLIC_VIP_BOOKING_ENABLED).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={cn(
                            "customer-filter",
                            typeFilter === key && "active",
                          )}
                          onClick={() => setCategory(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>

                <div className="customer-section-heading">
                  <div>
                    <p className="customer-eyebrow">Choose your setting</p>
                    <h2>{catalogHeading}</h2>
                  </div>
                  <Music2 size={30} aria-hidden="true" />
                </div>

                <div className="customer-room-groups">
                  {roomGroups.map((group) => (
                    <section className="customer-room-group" key={group.key}>
                      <div className="customer-room-group-heading">
                        <p className="customer-eyebrow">{group.eyebrow}</p>
                        <h3>
                          {group.rooms.length} {group.label}
                        </h3>
                      </div>

                      <ul className="customer-packages">
                        {group.rooms.map((room) => (
                          <li key={room.code}>
                            <button
                              type="button"
                              className="customer-package-card"
                              onClick={() => selectRoom(room)}
                            >
                                <div
                                  ref={room.code === "OR" ? oceanRoomImageRef : undefined}
                                  className={cn(
                                    "customer-package-image",
                                    room.bookingType === "vip" && "vip-image",
                                    room.code === "OR" && "ocean-room-image",
                                  )}
                                >
                                {room.imageUrl ? (
                                  <Image
                                    src={room.imageUrl}
                                    loader={customerImageLoader}
                                    alt={resourcePublicName(room)}
                                    fill
                                    sizes="(max-width: 800px) calc(100vw - 2rem), (max-width: 1200px) calc(50vw - 3rem), 540px"
                                  />
                                ) : (
                                  <div
                                    style={{
                                      background:
                                        room.imageGradient ?? "#262626",
                                      width: "100%",
                                      height: "100%",
                                    }}
                                  />
                                )}
                                {room.code === "OR" &&
                                  oceanMermaidState === "swimming" && (
                                    <span
                                      className="ocean-room-mermaid"
                                      aria-hidden="true"
                                      onAnimationEnd={() =>
                                        setOceanMermaidState("finished")
                                      }
                                    >
                                      {(
                                        [
                                          "fin",
                                          "tail",
                                          "body",
                                        ] as const
                                      ).map((part) => (
                                        <Image
                                          className={cn(
                                            "ocean-room-mermaid-part",
                                            `ocean-room-mermaid-${part}`,
                                          )}
                                          src="/images/ocean-mermaid-easter-egg.png"
                                          alt=""
                                          width={900}
                                          height={506}
                                          unoptimized
                                          key={part}
                                        />
                                      ))}
                                    </span>
                                  )}
                                <span className="customer-package-type">
                                  {room.bookingType === "vip"
                                    ? "VIP section"
                                    : "Party room with karaoke"}
                                </span>
                              </div>
                              <div
                                className={cn(
                                  "customer-package-body",
                                  room.bookingType === "vip" &&
                                    "customer-package-body-vip",
                                )}
                              >
                                <div className="customer-package-title-row">
                                  <h3>{resourcePublicName(room)}</h3>
                                  <ArrowRight size={20} aria-hidden="true" />
                                </div>
                                <div className="customer-package-facts">
                                  <span>
                                    <Users size={16} /> Up to {room.capacityMax}
                                  </span>
                                  <span>
                                    <Clock3 size={16} />{" "}
                                    {room.bookingType === "vip"
                                      ? `${room.minHours}-hour seating`
                                      : `${room.minHours}-${room.maxHours} hrs`}
                                  </span>
                                </div>
                                <div
                                  className={cn(
                                    "customer-package-footer",
                                    room.bookingType === "vip" &&
                                      "customer-package-footer-vip",
                                  )}
                                >
                                  {room.bookingType !== "vip" && (
                                    <p className="customer-package-price">
                                      {formatMoney(
                                        displayBookingTotalCents(
                                          room,
                                          date,
                                          2,
                                          pricing,
                                        ),
                                      )}{" "}
                                      <span>
                                        for 2 hours{bookingSavingsCents(room, date, 2, pricing) > 0 ? ` · Save ${formatMoney(bookingSavingsCents(room, date, 2, pricing))}` : ""}
                                      </span>
                                    </p>
                                  )}
                                  <span className="customer-package-action">
                                    View times
                                  </span>
                                </div>
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>

                <footer className="customer-about">
                  <div>
                    <p className="customer-eyebrow">More than a microphone</p>
                    <h3>A full night out under one roof.</h3>
                  </div>
                  <div>
                    <p>{VENUE_ABOUT}</p>
                    <p className="customer-about-note">{VENUE_ABOUT_NOTE}</p>
                    <p className="customer-about-note">Reservations are non-refundable.</p>
                  </div>
                </footer>

                <footer className="customer-policy-footer">
                  <div>
                    <p>
                      By continuing to payment, you consent to transactional SMS
                      messages about checkout, booking confirmation, reservation
                      changes, and check-in for karaoke or VIP bookings. Message
                      and data rates may apply. Reply STOP to opt out.
                    </p>
                    <p>
                      Hours: Sunday-Thursday 11:00 AM-11:00 PM; Friday-Saturday
                      11:00 AM-1:00 AM. Reservation changes must be made at least
                      24 hours before the scheduled start time. Karaoke rooms
                      must end by 12:30 AM Friday-Saturday and 10:30 PM Sunday-Thursday.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="customer-policy-link"
                    aria-haspopup="dialog"
                    onClick={() => setShowBookingPolicy(true)}
                  >
                    Refund &amp; reservation policy
                  </button>
                </footer>
              </>
          </main>
        </>
      )}

      {step === "details" && selectedResource && (
        <div className="customer-shell-main customer-shell-details">
          <CustomerRoomDetails
            key={selectedResource.code}
            resource={selectedResource}
            pricing={pricing}
            date={date}
            guests={guests}
            onDateChange={handleDateChange}
            onGuestsChange={(next) => {
              setGuests(next);
              syncUrl({ guests: next });
            }}
            guestName={guestName}
            guestEmail={guestEmail}
            guestPhone={guestPhone}
            initialStartsAt={isBuyKioskBooking && searchParams.get("quick") === "1" ? searchParams.get("startsAt") : null}
            onGuestNameChange={setGuestName}
            onGuestEmailChange={setGuestEmail}
            onGuestPhoneChange={setGuestPhone}
            submitting={submitting}
            error={error}
            onSubmit={submitBooking}
          />
        </div>
      )}

      {showBookingPolicy && (
        <div
          className="customer-policy-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowBookingPolicy(false);
            }
          }}
        >
          <div
            className="customer-policy-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-policy-title"
          >
            <p className="customer-eyebrow">Before you book</p>
            <h2 id="customer-policy-title">Refund &amp; reservation policy</h2>
            <div className="customer-policy-sections">
              <section>
                <h3>Refunds and changes</h3>
                <p>
                  All karaoke and VIP reservations are non-refundable and
                  cannot be cancelled. Changes must be made through the link in
                  your confirmation at least 24 hours before the scheduled
                  start time and remain subject to availability. Changes are
                  not available inside 24 hours.
                </p>
              </section>
              <section>
                <h3>VIP packages</h3>
                <p>
                  VIP food, drink, and activity selections and quantities are
                  final once payment is completed and cannot be changed.
                </p>
              </section>
              <section>
                <h3>Venue hours and age policy</h3>
                <p>
                  Sunday through Thursday: 11:00 AM-11:00 PM. Friday and
                  Saturday: 11:00 AM-1:00 AM. Karaoke rooms must end by 12:30 AM
                  Friday-Saturday and 10:30 PM Sunday-Thursday. On Par is family-friendly for all
                  ages Sunday through Thursday and is 21+ after 10:00 PM on
                  Friday and Saturday.
                </p>
              </section>
              <section>
                <h3>Booking texts</h3>
                <p>
                  By continuing to payment, you consent to transactional SMS
                  messages for checkout, booking confirmations, reservation
                  updates, and check-in. Message and data rates may apply. Reply
                  STOP to opt out.
                </p>
              </section>
            </div>
            <button
              type="button"
              className="customer-policy-close"
              onClick={() => setShowBookingPolicy(false)}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
