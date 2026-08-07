"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { format, isToday, parseISO } from "date-fns";
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  Info,
  Plus,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  RESOURCES,
  VENUE_ABOUT,
  VENUE_ABOUT_NOTE,
  VENUE_HERO_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
  VENUE_PHONE,
  resourcePublicName,
  type ResourceDef,
} from "@/lib/constants";
import { CustomerRoomDetails } from "@/components/book/CustomerRoomDetails";
import {
  displayHourlyRateCents,
  displayPriceContext,
} from "@/lib/pricing";
import type { VipAddonCode } from "@/lib/types/reservation";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type TypeFilter = "all" | "karaoke" | "vip";
type Step = "packages" | "details";

function hashToFilter(hash: string): TypeFilter {
  const h = decodeURIComponent(hash.replace(/^#/, "")).toLowerCase();
  if (h.includes("karaoke")) return "karaoke";
  if (h.includes("vip")) return "vip";
  return "all";
}

function filterToHash(filter: TypeFilter): string {
  if (filter === "karaoke") return "#Karaoke%20Rooms";
  if (filter === "vip") return "#VIP%20Rooms";
  return "";
}

function formatDateLabel(dateIso: string): string {
  const d = parseISO(`${dateIso}T12:00:00`);
  const label = format(d, "EEE, MMM d");
  return isToday(d) ? `${label} (Today)` : label;
}

export function CustomerBookingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialDate =
    searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
  const initialGuests = Math.max(
    1,
    Number(searchParams.get("guests")) || 1,
  );
  const initialRoom = searchParams.get("room") ?? "";
  const initialEmail =
    searchParams.get("email") ?? searchParams.get("guestEmail") ?? "";

  const [step, setStep] = useState<Step>(initialRoom ? "details" : "packages");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(() =>
    typeof window === "undefined" ? "all" : hashToFilter(window.location.hash),
  );
  const [date, setDate] = useState(initialDate);
  const [guests, setGuests] = useState(initialGuests);
  const [selectedResource, setSelectedResource] = useState<ResourceDef | null>(
    () => RESOURCES.find((r) => r.code === initialRoom) ?? null,
  );
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState(initialEmail);
  const [guestPhone, setGuestPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"packages" | "inquiry">(
    "packages",
  );

  const syncUrl = useCallback(
    (patch: { date?: string; guests?: number; room?: string | null }) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("venue", params.get("venue") ?? "On Par Bar");
      if (patch.date !== undefined) params.set("date", patch.date);
      if (patch.guests !== undefined)
        params.set("guests", String(patch.guests));
      if (patch.room !== undefined) {
        if (patch.room) params.set("room", patch.room);
        else params.delete("room");
      }
      const hash =
        typeof window !== "undefined" ? window.location.hash : "";
      router.replace(`/?${params.toString()}${hash}`, { scroll: false });
    },
    [router, searchParams],
  );

  useEffect(() => {
    function onHashChange() {
      setTypeFilter(hashToFilter(window.location.hash));
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const rooms = useMemo(() => {
    return RESOURCES.filter((r) => {
      if (typeFilter === "all") return true;
      return r.bookingType === typeFilter;
    });
  }, [typeFilter]);

  function setCategory(filter: TypeFilter) {
    setTypeFilter(filter);
    const hash = filterToHash(filter);
    if (typeof window !== "undefined") {
      const url = `${window.location.pathname}${window.location.search}${hash}`;
      window.history.replaceState(null, "", url);
    }
  }

  function selectRoom(room: ResourceDef) {
    setSelectedResource(room);
    setGuests(Math.min(guests, room.capacityMax));
    setStep("details");
    setError(null);
    syncUrl({ room: room.code });
  }

  function backToPackages() {
    setStep("packages");
    setSelectedResource(null);
    setError(null);
    syncUrl({ room: null });
  }

  async function submitBooking(payload: {
    startsAt: string;
    durationMinutes: number;
    vipAddon: VipAddonCode | null;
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
        vipAddon: payload.vipAddon,
        checkout: true,
      }),
    });

    const body = await res.json();
    setSubmitting(false);

    if (!res.ok) {
      setError(body.error ?? "Booking failed");
      return;
    }

    if (body.payUrl) {
      window.location.href = body.payUrl;
      return;
    }

    setError(
      "Booking created but no payment link was returned. Please try again or call us.",
    );
  }

  return (
    <div className="customer-shell">
      <header className="customer-topbar">
        {step === "details" ? (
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
        <Link href="/" className="customer-logo" aria-label="On Par home">
          <Image
            src={VENUE_LOGO_URL}
            alt={VENUE_NAME}
            width={260}
            height={52}
            className="customer-logo-img"
            priority
          />
        </Link>
        <a
          href={`tel:${VENUE_PHONE.replace(/\D/g, "")}`}
          className="customer-icon-btn"
          aria-label="Contact"
        >
          <Info size={20} />
        </a>
      </header>

      {step === "packages" && (
        <>
          <div
            className="customer-hero"
            style={{ backgroundImage: `url(${VENUE_HERO_URL})` }}
          />

          <section className="customer-desktop-intro">
            <h2>Plan Your Visit</h2>
            <p>{VENUE_ABOUT}</p>
            <p>{VENUE_ABOUT_NOTE}</p>
          </section>

          <div className="customer-shell-main">
          <div className="customer-tabs">
            <button
              type="button"
              className={cn(
                "customer-tab",
                activeTab === "packages" && "active",
              )}
              onClick={() => setActiveTab("packages")}
            >
              Event Packages
            </button>
            <button
              type="button"
              className={cn(
                "customer-tab",
                activeTab === "inquiry" && "active",
              )}
              onClick={() => setActiveTab("inquiry")}
            >
              Event Inquiry
            </button>
          </div>

          {activeTab === "inquiry" ? (
            <section className="customer-inquiry">
              <h2>Event Inquiry</h2>
              <p>
                For large groups, private events, or questions about packages,
                call us at{" "}
                <a href={`tel:${VENUE_PHONE.replace(/\D/g, "")}`}>
                  {VENUE_PHONE}
                </a>
                .
              </p>
            </section>
          ) : (
            <>
              <button
                type="button"
                className="customer-date-row"
                onClick={() =>
                  (
                    document.getElementById(
                      "customer-date-input",
                    ) as HTMLInputElement | null
                  )?.showPicker?.()
                }
              >
                <Calendar size={20} className="customer-date-icon" />
                <div className="customer-date-label">
                  <span>Select Date</span>
                  <strong suppressHydrationWarning>
                    {formatDateLabel(date)}
                  </strong>
                </div>
                <ChevronDown size={18} className="customer-date-chevron" />
                <input
                  id="customer-date-input"
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    syncUrl({ date: e.target.value });
                  }}
                />
              </button>

              <h2 className="customer-section-title">Choose your package</h2>

              <div className="customer-filters">
                {(
                  [
                    ["all", "All"],
                    ["karaoke", "Karaoke Rooms"],
                    ["vip", "VIP Rooms"],
                  ] as const
                ).map(([key, label]) => (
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

              <ul className="customer-packages">
                {rooms.map((room) => (
                  <li key={room.code}>
                    <button
                      type="button"
                      className="customer-package-card"
                      onClick={() => selectRoom(room)}
                    >
                      <div className="customer-package-image">
                        {room.imageUrl ? (
                          <img
                            src={room.imageUrl}
                            alt={resourcePublicName(room)}
                          />
                        ) : (
                          <div
                            style={{
                              background:
                                room.imageGradient ??
                                "linear-gradient(135deg, #222, #444)",
                              width: "100%",
                              height: "100%",
                            }}
                          />
                        )}
                      </div>
                      <div className="customer-package-body">
                        <h3>{resourcePublicName(room)}</h3>
                        <p className="customer-package-price">
                          {formatMoney(displayHourlyRateCents(room, date))}{" "}
                          <span>{displayPriceContext(room, date)}</span>
                        </p>
                        <p className="customer-package-meta">
                          {room.capacityMin}-{room.capacityMax} Guests
                        </p>
                        <p className="customer-package-meta">
                          {room.minHours}-{room.maxHours} Hrs
                        </p>
                      </div>
                      <Plus size={20} className="customer-package-plus" />
                    </button>
                  </li>
                ))}
              </ul>

              <footer className="customer-about">
                <h3>About Our Venue</h3>
                <p>{VENUE_ABOUT}</p>
                <p className="customer-about-note">{VENUE_ABOUT_NOTE}</p>
                <p className="customer-about-note">
                  We do not offer refunds.
                </p>
              </footer>
            </>
          )}
          </div>
        </>
      )}

      {step === "details" && selectedResource && (
        <div className="customer-shell-main">
        <CustomerRoomDetails
          key={`${selectedResource.code}-${date}`}
          resource={selectedResource}
          date={date}
          guests={guests}
          onDateChange={(next) => {
            setDate(next);
            syncUrl({ date: next });
          }}
          onGuestsChange={(next) => {
            setGuests(next);
            syncUrl({ guests: next });
          }}
          guestName={guestName}
          guestEmail={guestEmail}
          guestPhone={guestPhone}
          onGuestNameChange={setGuestName}
          onGuestEmailChange={setGuestEmail}
          onGuestPhoneChange={setGuestPhone}
          submitting={submitting}
          error={error}
          onSubmit={submitBooking}
          formatDateLabel={formatDateLabel}
        />
        </div>
      )}
    </div>
  );
}
