"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock3,
  LockKeyhole,
  Users,
} from "lucide-react";
import Image from "next/image";
import { CustomerDatePicker } from "@/components/book/CustomerDatePicker";
import type { ResourceDef } from "@/lib/constants";
import { resourcePublicName } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import {
  displayBookingTotalCents,
  displayHourlyRateCents,
  displayPriceContext,
} from "@/lib/pricing";
import type { VipAddonCode } from "@/lib/types/reservation";
import { VIP_ADDONS, VIP_PACKAGE_NOTE } from "@/lib/vip-addons";
import { cn } from "@/lib/utils";

type BookingSlot = { startsAt: string; label: string; available: boolean };

type Props = {
  resource: ResourceDef;
  date: string;
  guests: number;
  onDateChange: (date: string) => void;
  onGuestsChange: (guests: number) => void;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  onGuestNameChange: (v: string) => void;
  onGuestEmailChange: (v: string) => void;
  onGuestPhoneChange: (v: string) => void;
  submitting: boolean;
  error: string | null;
  onSubmit: (payload: {
    startsAt: string;
    durationMinutes: number;
    vipAddon: VipAddonCode | null;
  }) => void;
};

const SLOTS_PER_PAGE = 12;

export function CustomerRoomDetails({
  resource,
  date,
  guests,
  onDateChange,
  onGuestsChange,
  guestName,
  guestEmail,
  guestPhone,
  onGuestNameChange,
  onGuestEmailChange,
  onGuestPhoneChange,
  submitting,
  error,
  onSubmit,
}: Props) {
  const [durationHours, setDurationHours] = useState(resource.minHours);
  const [vipAddon, setVipAddon] = useState<VipAddonCode | null>(null);
  const [selectedStartsAt, setSelectedStartsAt] = useState<string | null>(null);
  const [slotPage, setSlotPage] = useState(0);
  const [showContact, setShowContact] = useState(false);
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const durationOptions = useMemo(() => {
    const options: number[] = [];
    for (let h = Math.ceil(resource.minHours); h <= resource.maxHours; h += 1) {
      options.push(h);
    }
    return options;
  }, [resource]);

  useEffect(() => {
    let requestId = 0;

    async function load() {
      const id = ++requestId;
      setSlotsLoading(true);
      setSlotsError(null);
      try {
        const res = await fetch(
          `/api/availability?resourceCode=${resource.code}&date=${date}&durationMinutes=${Math.round(durationHours * 60)}`,
        );
        const body = (await res.json()) as {
          slots?: BookingSlot[];
          error?: string;
        };
        if (id !== requestId) return;
        if (!res.ok) {
          setSlots([]);
          setSlotsError(
            body.error?.includes("reservations")
              ? "Booking system is still being set up. Please try again in a few minutes or call us to book."
              : (body.error ?? "Could not load available times"),
          );
          return;
        }
        const nextSlots = body.slots ?? [];
        setSlots(nextSlots);
        setSelectedStartsAt((current) => {
          if (
            current &&
            nextSlots.some((s) => s.startsAt === current && s.available)
          ) {
            return current;
          }
          return nextSlots.find((slot) => slot.available)?.startsAt ?? null;
        });
        setSlotPage(0);
      } catch {
        if (id !== requestId) return;
        setSlots([]);
        setSlotsError("Could not load available times. Please try again.");
      } finally {
        if (id === requestId) setSlotsLoading(false);
      }
    }

    void load();
    return () => {
      requestId += 1;
    };
  }, [resource.code, date, durationHours]);

  const pagedSlots = slots.slice(
    slotPage * SLOTS_PER_PAGE,
    slotPage * SLOTS_PER_PAGE + SLOTS_PER_PAGE,
  );
  const totalPages = Math.max(1, Math.ceil(slots.length / SLOTS_PER_PAGE));
  const availableSlotCount = slots.filter((slot) => slot.available).length;
  const hourlyRateCents = displayHourlyRateCents(resource, date);
  const hourlyLabel = formatMoney(hourlyRateCents);
  const priceContext = displayPriceContext(resource, date);

  function handleContinue() {
    if (!selectedStartsAt) return;
    if (resource.bookingType === "vip" && !vipAddon) return;
    setShowContact(true);
  }

  function handleSubmit() {
    if (!selectedStartsAt) return;
    onSubmit({
      startsAt: selectedStartsAt,
      durationMinutes: Math.round(durationHours * 60),
      vipAddon: resource.bookingType === "vip" ? vipAddon : null,
    });
  }

  return (
    <section className="customer-details customer-details-rex">
      <div className="customer-details-header">
        <div
          className={cn(
            "customer-details-header-image",
            resource.bookingType === "vip" && "vip-image",
          )}
        >
          {resource.imageUrl ? (
            <Image
              src={resource.imageUrl}
              alt={resourcePublicName(resource)}
              fill
              sizes="(max-width: 800px) 100vw, 1100px"
              loading="eager"
            />
          ) : null}
        </div>
        <div className="customer-details-header-shade" />
        <div className="customer-details-header-body">
          <p className="customer-details-kicker">
            {resource.bookingType === "vip" ? "VIP section" : "Private karaoke"}
          </p>
          <h1>{resourcePublicName(resource)}</h1>
          <div className="customer-details-hero-meta">
            <span>
              <Users size={16} /> Up to {resource.capacityMax} guests
            </span>
            <span>
              <Clock3 size={16} /> {resource.minHours}-{resource.maxHours} hours
            </span>
          </div>
          <p className="customer-details-hero-price">
            {hourlyLabel} <span>{priceContext}</span>
          </p>
        </div>
      </div>

      {resource.bookingType === "vip" && (
        <p className="customer-vip-note">{VIP_PACKAGE_NOTE}</p>
      )}

      <div className="customer-details-date-picker">
        <p className="customer-control-label">Choose your date</p>
        <CustomerDatePicker date={date} onChange={onDateChange} compact />
      </div>

      <div className="customer-details-selects">
        <label>
          <Users className="customer-details-select-icon" size={20} />
          <span className="customer-details-select-copy">
            <span>Guests</span>
            <select
              value={guests}
              onChange={(e) => onGuestsChange(Number(e.target.value))}
            >
              {Array.from(
                { length: resource.capacityMax - resource.capacityMin + 1 },
                (_, i) => resource.capacityMin + i,
              ).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </span>
        </label>
        <label>
          <Clock3 className="customer-details-select-icon" size={20} />
          <span className="customer-details-select-copy">
            <span>Duration</span>
            <select
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
            >
              {durationOptions.map((h) => (
                <option key={h} value={h}>
                  {h} Hour{h === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </span>
        </label>
      </div>

      {resource.bookingType === "vip" && (
        <div className="customer-vip-addons">
          <p className="customer-details-subhead">Choose your add-on</p>
          {VIP_ADDONS.map((addon) => (
            <label key={addon.code} className="customer-vip-addon-option">
              <input
                type="radio"
                name="vipAddon"
                checked={vipAddon === addon.code}
                onChange={() => setVipAddon(addon.code)}
              />
              {addon.label}
            </label>
          ))}
        </div>
      )}

      <div className="customer-time-section-heading">
        <div>
          <p className="customer-eyebrow">Choose your entrance</p>
          <h2 className="customer-details-subhead">Available start times</h2>
        </div>
        {!slotsLoading && !slotsError && slots.length > 0 ? (
          <span>{availableSlotCount} available</span>
        ) : null}
      </div>
      {slotsLoading ? (
        <p className="section-note">Loading available times…</p>
      ) : slotsError ? (
        <p className="form-error">{slotsError}</p>
      ) : slots.length === 0 ? (
        <p className="form-error">No times available for this date and duration.</p>
      ) : (
        <div className="customer-time-grid-wrap">
          <button
            type="button"
            className="customer-time-nav"
            disabled={slotPage === 0}
            onClick={() => setSlotPage((p) => Math.max(0, p - 1))}
            aria-label="Earlier times"
          >
            <ChevronLeft size={20} />
          </button>
          <div className="customer-time-grid">
            {pagedSlots.map((slot) => (
              <button
                key={slot.startsAt}
                type="button"
                className={cn(
                  "customer-time-slot",
                  selectedStartsAt === slot.startsAt && "active",
                  !slot.available && "booked",
                )}
                disabled={!slot.available}
                onClick={() => setSelectedStartsAt(slot.startsAt)}
              >
                <strong>{slot.label}</strong>
                <span>
                  {slot.available
                    ? `${hourlyLabel} ${priceContext.replace("from ", "")}`
                    : "Booked"}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="customer-time-nav"
            disabled={slotPage >= totalPages - 1}
            onClick={() => setSlotPage((p) => p + 1)}
            aria-label="Later times"
          >
            <ChevronRight size={20} />
          </button>
        </div>
      )}

      {showContact && (
        <div className="customer-contact-block">
          <h2 className="customer-details-subhead">Your information</h2>
          <label>
            Name
            <input
              value={guestName}
              onChange={(e) => onGuestNameChange(e.target.value)}
              autoComplete="name"
            />
          </label>
          <label>
            Email
            <input
              type="email"
              value={guestEmail}
              onChange={(e) => onGuestEmailChange(e.target.value)}
              autoComplete="email"
            />
          </label>
          <label>
            Phone
            <input
              type="tel"
              value={guestPhone}
              onChange={(e) => onGuestPhoneChange(e.target.value)}
              placeholder="+1..."
              autoComplete="tel"
            />
          </label>
        </div>
      )}

      {error && <p className="form-error">{error}</p>}

      {!showContact ? (
        <button
          type="button"
          className="customer-cta"
          disabled={
            !selectedStartsAt ||
            (resource.bookingType === "vip" && !vipAddon) ||
            slotsLoading
          }
          onClick={handleContinue}
        >
          Continue <ArrowRight size={18} />
        </button>
      ) : (
        <button
          type="button"
          className="customer-cta"
          disabled={submitting}
          onClick={handleSubmit}
        >
          <LockKeyhole size={17} />
          {submitting ? (
            "Processing..."
          ) : (
            <>
              Continue to payment
              <strong>
                {formatMoney(
                  displayBookingTotalCents(resource, date, durationHours),
                )}
              </strong>
            </>
          )}
        </button>
      )}
    </section>
  );
}
