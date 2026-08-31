"use client";

import {
  addDays,
  format,
  parseISO,
} from "date-fns";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  Clock3,
  CreditCard,
  DoorOpen,
  ExternalLink,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  RESOURCES,
  VENUE_HOME_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
  resourcePublicName,
} from "@/lib/constants";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { VipAddonModification } from "@/components/modify/VipAddonModification";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { todayInVenue } from "@/lib/venue-time";
import { cn } from "@/lib/utils";
import type { VipCatalog, VipPackage } from "@/lib/vip-package";

type AvailableSlot = {
  startsAt: string;
  label: string;
};

type CustomerModifyReservation = {
  id: string;
  confirmationCode: string;
  resourceCode: string;
  resourceName: string;
  bookingType: "karaoke" | "vip";
  guestName: string;
  guestEmail: string | null;
  partySize: number;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  priceCents: number;
  paymentStatus: string;
  status: string;
  vipAddon: string | null;
};

type ModifyPayload = {
  reservation: CustomerModifyReservation;
  date: string;
  resourceCode: string;
  durationMinutes: number;
  slots: AvailableSlot[];
  quote: {
    previousTotalCents: number;
    nextTotalCents: number;
    additionalAmountCents: number;
    paymentRequired: boolean;
  };
  modifiable: boolean;
  reason: string | null;
  faqUrl: string;
  payUrl?: string | null;
  vipCatalog?: VipCatalog;
  vipPackage?: VipPackage;
};

type Props = {
  reservationId: string;
  token: string;
  paymentStatus?: string;
};

type Selection = {
  date: string;
  resourceCode: string;
  durationMinutes: number;
};

const SLOTS_PER_PAGE = 12;

export function ModifyReservationClient({
  reservationId,
  token,
  paymentStatus,
}: Props) {
  const [payload, setPayload] = useState<ModifyPayload | null>(null);
  const [date, setDate] = useState(() => todayInVenue());
  const [resourceCode, setResourceCode] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(0);
  const [selectedStartsAt, setSelectedStartsAt] = useState<string | null>(null);
  const [slotPage, setSlotPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const requestId = useRef(0);

  const loadReservation = useCallback(
    async (selection?: Partial<Selection>) => {
      if (!reservationId || !token) {
        setError("This modification link is missing reservation details.");
        setLoading(false);
        return;
      }

      const currentRequest = ++requestId.current;
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({ token });
      if (selection?.date) params.set("date", selection.date);
      if (selection?.resourceCode) {
        params.set("resourceCode", selection.resourceCode);
      }
      if (selection?.durationMinutes) {
        params.set("durationMinutes", String(selection.durationMinutes));
      }

      try {
        const res = await fetch(
          `/api/reservations/${reservationId}/modify?${params.toString()}`,
          { cache: "no-store" },
        );
        const body = (await res.json()) as ModifyPayload & { error?: string };
        if (currentRequest !== requestId.current) return;
        if (!res.ok) {
          setError(body.error ?? "Could not load this reservation.");
          if (!payload) setPayload(null);
          return;
        }

        setPayload(body);
        setDate(body.date);
        setResourceCode(body.resourceCode);
        setDurationMinutes(body.durationMinutes);
        setSelectedStartsAt((current) => {
          if (current && body.slots.some((slot) => slot.startsAt === current)) {
            return current;
          }
          return body.slots[0]?.startsAt ?? null;
        });
        setSlotPage(0);
      } catch {
        if (currentRequest === requestId.current) {
          setError("Could not load available times. Please try again.");
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    },
    [reservationId, token, payload],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadReservation(), 0);
    return () => window.clearTimeout(timer);
    // Initial reservation lookup only; later loads are driven by selections.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservationId, token]);

  const reservation = payload?.reservation ?? null;
  const roomOptions = useMemo(
    () =>
      reservation
        ? RESOURCES.filter(
            (resource) =>
              resource.bookingType === reservation.bookingType &&
              reservation.partySize >= resource.capacityMin &&
              reservation.partySize <= resource.capacityMax,
          )
        : [],
    [reservation],
  );
  const selectedResource = RESOURCES.find(
    (resource) => resource.code === resourceCode,
  );
  const durationOptions = useMemo(() => {
    if (!selectedResource) return [];
    const values: number[] = [];
    for (
      let minutes = selectedResource.minHours * 60;
      minutes <= selectedResource.maxHours * 60;
      minutes += 60
    ) {
      values.push(minutes);
    }
    return values;
  }, [selectedResource]);
  const dateChoices = useMemo(() => {
    const today = todayInVenue();
    const values = Array.from({ length: 8 }, (_, index) =>
      format(addDays(parseISO(today), index), "yyyy-MM-dd"),
    );
    if (!values.includes(date)) values.push(date);
    return values;
  }, [date]);
  const pagedSlots = useMemo(() => {
    const slots = payload?.slots ?? [];
    return slots.slice(
      slotPage * SLOTS_PER_PAGE,
      slotPage * SLOTS_PER_PAGE + SLOTS_PER_PAGE,
    );
  }, [payload?.slots, slotPage]);
  const totalPages = Math.max(
    1,
    Math.ceil((payload?.slots.length ?? 0) / SLOTS_PER_PAGE),
  );

  async function updateSelection(next: Partial<Selection>) {
    setSaved(false);
    const merged = {
      date: next.date ?? date,
      resourceCode: next.resourceCode ?? resourceCode,
      durationMinutes: next.durationMinutes ?? durationMinutes,
    };
    setDate(merged.date);
    setResourceCode(merged.resourceCode);
    setDurationMinutes(merged.durationMinutes);
    await loadReservation(merged);
  }

  async function handleRoomChange(nextResourceCode: string) {
    const resource = RESOURCES.find((item) => item.code === nextResourceCode);
    if (!resource) return;
    const stepMinutes = 60;
    const min = resource.minHours * 60;
    const max = resource.maxHours * 60;
    const nextDuration = Math.min(
      max,
      Math.max(min, Math.round(durationMinutes / stepMinutes) * stepMinutes),
    );
    await updateSelection({
      resourceCode: nextResourceCode,
      durationMinutes: nextDuration,
    });
  }

  async function saveChange() {
    if (!selectedStartsAt || !resourceCode || !durationMinutes) return;
    setSaving(true);
    setError(null);
    setSaved(false);

    try {
      const res = await fetch(`/api/reservations/${reservationId}/modify`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          startsAt: selectedStartsAt,
          resourceCode,
          durationMinutes,
        }),
      });
      const body = (await res.json()) as ModifyPayload & { error?: string };
      if (!res.ok) {
        setError(body.error ?? "Could not modify this reservation.");
        return;
      }

      setPayload(body);
      if (body.payUrl) {
        window.location.assign(body.payUrl);
        return;
      }
      setDate(body.date);
      setResourceCode(body.resourceCode);
      setDurationMinutes(body.durationMinutes);
      setSelectedStartsAt(body.reservation.startsAt);
      setSaved(true);
    } finally {
      setSaving(false);
    }
  }

  const initialLoading = loading && !payload;

  return (
    <main className="modify-shell">
      <header className="modify-topbar">
        <Link href="/" className="customer-icon-btn" aria-label="Back to booking">
          <ChevronLeft size={22} />
        </Link>
        <a href={VENUE_HOME_URL} aria-label="On Par home">
          <Image
            src={VENUE_LOGO_URL}
            alt={VENUE_NAME}
            width={260}
            height={52}
            className="customer-logo-img"
            priority
          />
        </a>
        <span className="customer-topbar-spacer" />
      </header>

      <section className="modify-panel">
        <p className="customer-details-kicker">Reservation changes</p>
        <h1>
          {reservation?.bookingType === "vip"
            ? "Add to your VIP package"
            : "Choose your new reservation"}
        </h1>
        <p className="modify-copy">
          {reservation?.bookingType === "vip"
            ? "More than 24 hours before your start time, you may add package items. Existing items cannot be reduced or removed, and your VIP section, date, and time stay fixed."
            : "Changes must be made at least 24 hours before the scheduled start time. You will only pay when a new room or longer reservation costs more than the booking you already purchased."}
        </p>

        {initialLoading ? (
          <p className="section-note">Loading reservation...</p>
        ) : error && !payload ? (
          <p className="form-error">{error}</p>
        ) : payload && reservation ? (
          <>
            <div className="modify-current-strip">
              <div>
                <span>Current booking</span>
                <strong>{reservation.resourceName}</strong>
              </div>
              <div>
                <span>Date and time</span>
                <strong>
                  {format(parseISO(reservation.startsAt), "EEE, MMM d")} ·{" "}
                  {formatTimeRange(reservation.startsAt, reservation.endsAt)}
                </strong>
              </div>
              <div>
                <span>Confirmation</span>
                <strong>{reservation.confirmationCode}</strong>
              </div>
            </div>

            {paymentStatus === "complete" && reservation.bookingType === "vip" && (
              <div className="modify-success" role="status">
                <Check size={18} />
                VIP additions paid and added to your package.
              </div>
            )}
            {paymentStatus === "processing" && reservation.bookingType === "vip" && (
              <p className="section-note">
                GoTab is still confirming the add-on payment. Your existing VIP
                package remains active while this finishes.
              </p>
            )}

            {saved && (
              <div className="modify-success" role="status">
                <Check size={18} />
                Reservation updated. A fresh confirmation was sent.
              </div>
            )}

            {!payload.modifiable ? (
              <p className="form-error">
                {payload.reason ?? "This reservation cannot be modified online."}
              </p>
            ) : reservation.bookingType === "vip" && payload.vipCatalog && payload.vipPackage ? (
              <VipAddonModification
                reservationId={reservationId}
                token={token}
                catalog={payload.vipCatalog}
                currentPackage={payload.vipPackage}
              />
            ) : (
              <div className={cn("modify-builder", loading && "is-loading")}>
                <section className="modify-step">
                  <div className="modify-step-heading">
                    <CalendarDays size={19} />
                    <div>
                      <span>Step 1</span>
                      <h2>Pick a date</h2>
                    </div>
                  </div>
                  <div className="modify-date-strip">
                    {dateChoices.map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        className={cn(choice === date && "active")}
                        disabled={loading}
                        onClick={() => void updateSelection({ date: choice })}
                      >
                        <span>{format(parseISO(choice), "EEE")}</span>
                        <strong>{format(parseISO(choice), "d")}</strong>
                        <small>{format(parseISO(choice), "MMM")}</small>
                      </button>
                    ))}
                  </div>
                  <BrandedCalendar
                    date={date}
                    minDate={todayInVenue()}
                    label="Choose another date"
                    onChange={(nextDate) =>
                      void updateSelection({ date: nextDate })
                    }
                    className="modify-calendar-field"
                  />
                </section>

                <section className="modify-step">
                  <div className="modify-step-heading">
                    <DoorOpen size={19} />
                    <div>
                      <span>Step 2</span>
                      <h2>Choose a room</h2>
                    </div>
                  </div>
                  <div className="modify-room-grid">
                    {roomOptions.map((room) => (
                      <button
                        key={room.code}
                        type="button"
                        className={cn(room.code === resourceCode && "active")}
                        disabled={loading}
                        onClick={() => void handleRoomChange(room.code)}
                      >
                        <strong>{resourcePublicName(room)}</strong>
                        <span>Up to {room.capacityMax}</span>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="modify-step">
                  <div className="modify-step-heading">
                    <Clock3 size={19} />
                    <div>
                      <span>Step 3</span>
                      <h2>Set your time</h2>
                    </div>
                  </div>
                  <div className="modify-duration-row" aria-label="Duration">
                    {durationOptions.map((minutes) => (
                      <button
                        key={minutes}
                        type="button"
                        className={cn(minutes === durationMinutes && "active")}
                        disabled={loading}
                        onClick={() =>
                          void updateSelection({ durationMinutes: minutes })
                        }
                      >
                        {minutes % 60 === 0
                          ? `${minutes / 60} hr`
                          : `${Math.floor(minutes / 60)}.5 hr`}
                      </button>
                    ))}
                  </div>

                  {loading ? (
                    <p className="section-note">Checking every calendar...</p>
                  ) : payload.slots.length === 0 ? (
                    <p className="form-error">
                      No conflict-free times are available for this selection.
                    </p>
                  ) : (
                    <div className="modify-time-grid">
                      {pagedSlots.map((slot) => (
                        <button
                          key={slot.startsAt}
                          type="button"
                          className={cn(
                            "customer-time-slot",
                            selectedStartsAt === slot.startsAt && "active",
                          )}
                          onClick={() => {
                            setSelectedStartsAt(slot.startsAt);
                            setSaved(false);
                          }}
                        >
                          <strong>{slot.label}</strong>
                          <span>{durationMinutes} min</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {totalPages > 1 && (
                    <div className="modify-pagination">
                      <button
                        type="button"
                        className="customer-filter"
                        disabled={slotPage === 0}
                        onClick={() =>
                          setSlotPage((page) => Math.max(0, page - 1))
                        }
                      >
                        Earlier
                      </button>
                      <span>{slotPage + 1} / {totalPages}</span>
                      <button
                        type="button"
                        className="customer-filter"
                        disabled={slotPage >= totalPages - 1}
                        onClick={() => setSlotPage((page) => page + 1)}
                      >
                        Later
                      </button>
                    </div>
                  )}
                </section>

                <div className="modify-price-bar">
                  <div>
                    <CreditCard size={19} />
                    <span>
                      {payload.quote.paymentRequired
                        ? "Additional amount due"
                        : "No additional payment"}
                    </span>
                  </div>
                  <strong>
                    {formatMoney(payload.quote.additionalAmountCents)}
                  </strong>
                </div>
                <p className="section-note">
                  Moving to a lower-priced room or time does not include a
                  refund or credit.
                </p>

                {error && <p className="form-error">{error}</p>}
                <button
                  type="button"
                  className="customer-cta"
                  disabled={
                    !selectedStartsAt ||
                    saving ||
                    loading ||
                    payload.slots.length === 0
                  }
                  onClick={saveChange}
                >
                  {saving
                    ? "Updating..."
                    : payload.quote.paymentRequired
                      ? `Continue to pay ${formatMoney(payload.quote.additionalAmountCents)}`
                      : "Confirm reservation change"}
                </button>
              </div>
            )}

            {reservation.bookingType === "karaoke" && (
              <a
                href={payload.faqUrl}
                target="_blank"
                rel="noreferrer"
                className="modify-faq-link"
              >
                Karaoke FAQ <ExternalLink size={15} />
              </a>
            )}
          </>
        ) : null}
      </section>
    </main>
  );
}
