"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Flag,
  LockKeyhole,
  Minus,
  Plus,
  Trash2,
  UtensilsCrossed,
  Users,
} from "lucide-react";
import Image from "next/image";
import { customerImageLoader } from "@/lib/customer-image-loader";
import { CustomerDatePicker } from "@/components/book/CustomerDatePicker";
import { KioskContactFields } from "@/components/checkin/KioskContactFields";
import type { ResourceDef } from "@/lib/constants";
import { KARAOKE_DEFAULT_BOOKING_HOURS, resourcePublicName } from "@/lib/constants";
import { quotePartyRoomAddons, type PartyRoomAddons } from "@/lib/party-room-package";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { VENUE_TIMEZONE } from "@/lib/venue-time";
import {
  displayBookingTotalCents,
  bookingSavingsCents,
  displayPriceContext,
} from "@/lib/pricing";
import { VIP_PACKAGE_INCLUDED } from "@/lib/vip-addons";
import {
  VIP_MINI_GOLF_BUNDLE_QUANTITY,
  vipCatalogFromVenuePricing,
  vipPackageRequestQuote,
  type VipPackageRequest,
} from "@/lib/vip-package";
import type { VenuePricingConfig } from "@/lib/pricing-config";
import { cn } from "@/lib/utils";
import { selectedBookingSlotIndex } from "@/lib/reservations/slot-selection";

type BookingSlot = { startsAt: string; label: string; available: boolean };

type Props = {
  resource: ResourceDef;
  pricing: VenuePricingConfig;
  date: string;
  guests: number;
  onDateChange: (date: string) => void;
  onGuestsChange: (guests: number) => void;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  isKioskBooking: boolean;
  initialStartsAt?: string | null;
  onGuestNameChange: (v: string) => void;
  onGuestEmailChange: (v: string) => void;
  onGuestPhoneChange: (v: string) => void;
  submitting: boolean;
  error: string | null;
  onSubmit: (payload: {
    startsAt: string;
    durationMinutes: number;
    vipPackage: VipPackageRequest | null;
    partyRoomAddons: PartyRoomAddons | null;
  }) => void;
};

const SLOTS_PER_PAGE = 12;
const VIP_PLATTER_ORDER = [
  "chicken-tenders",
  "mozzarella-sticks",
  "tater-kegs",
  "wings",
  "fry-platters",
] as const;

export function CustomerRoomDetails({
  resource,
  pricing,
  date,
  guests,
  onDateChange,
  onGuestsChange,
  guestName,
  guestEmail,
  guestPhone,
  isKioskBooking,
  initialStartsAt = null,
  onGuestNameChange,
  onGuestEmailChange,
  onGuestPhoneChange,
  submitting,
  error,
  onSubmit,
}: Props) {
  const [durationHours, setDurationHours] = useState(resource.bookingType === "karaoke" ? KARAOKE_DEFAULT_BOOKING_HOURS : resource.minHours);
  const [partyRoomAddons, setPartyRoomAddons] = useState<PartyRoomAddons>({});
  const vipCatalog = useMemo(
    () => vipCatalogFromVenuePricing(pricing),
    [pricing],
  );
  const [vipPackage, setVipPackage] = useState<VipPackageRequest>(() => ({
    foodItems: [],
    dessertQuantity: 0,
    miniGolfQuantity: 0,
    drinkCardCents: 0,
  }));
  const [foodItemToAdd, setFoodItemToAdd] = useState("");
  const [selectedStartsAt, setSelectedStartsAt] = useState<string | null>(initialStartsAt);
  const [slotPage, setSlotPage] = useState(0);
  const [showContact, setShowContact] = useState(false);
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [showVipPolicy, setShowVipPolicy] = useState(false);

  const durationOptions = useMemo(() => {
    const options: number[] = [];
    for (let h = Math.ceil(resource.minHours); h <= resource.maxHours; h += 1) {
      options.push(h);
    }
    return options;
  }, [resource]);

  useEffect(() => {
    let requestId = 0;

    async function load(background = false) {
      const id = ++requestId;
      if (!background) {
        setSlotsLoading(true);
        setSlotsError(null);
      }
      try {
        const res = await fetch(
          `/api/availability?resourceCode=${resource.code}&date=${date}&durationMinutes=${Math.round(durationHours * 60)}`,
        );
        const body = (await res.json()) as {
          slots?: BookingSlot[];
          nextAvailable?: BookingSlot & { date: string };
          error?: string;
        };
        if (id !== requestId) return;
        if (!res.ok) {
          setSlots([]);
          setSlotsError(
            body.error?.includes("Entertainment schedule")
              ? "Online booking is briefly paused while we refresh event availability. Please check back shortly."
              : body.error?.includes("reservations")
              ? "Booking system is still being set up. Please try again in a few minutes or call us to book."
              : (body.error ?? "Could not load available times"),
          );
          return;
        }
        const nextSlots = body.slots ?? [];
        if (
          resource.bookingType === "vip" &&
          !nextSlots.some((slot) => slot.available) &&
          body.nextAvailable?.date &&
          body.nextAvailable.date !== date
        ) {
          onDateChange(body.nextAvailable.date);
          return;
        }
        setSlots(nextSlots);
        setSelectedStartsAt((current) => {
          const nextIndex = selectedBookingSlotIndex(
            nextSlots,
            current,
            resource.bookingType === "vip",
          );
          setSlotPage(
            nextIndex >= 0 ? Math.floor(nextIndex / SLOTS_PER_PAGE) : 0,
          );
          return nextIndex >= 0 ? nextSlots[nextIndex].startsAt : null;
        });
      } catch {
        if (id !== requestId) return;
        setSlots([]);
        setSlotsError("Could not load available times. Please try again.");
      } finally {
        if (!background && id === requestId) setSlotsLoading(false);
      }
    }

    void load();
    const refreshTimer = window.setInterval(() => {
      void load(true);
    }, 30_000);
    return () => {
      window.clearInterval(refreshTimer);
      requestId += 1;
    };
  }, [resource.code, resource.bookingType, date, durationHours, onDateChange]);

  const pagedSlots = slots.slice(
    slotPage * SLOTS_PER_PAGE,
    slotPage * SLOTS_PER_PAGE + SLOTS_PER_PAGE,
  );
  const totalPages = Math.max(1, Math.ceil(slots.length / SLOTS_PER_PAGE));
  const availableSlotCount = slots.filter((slot) => slot.available).length;
  const priceContext = displayPriceContext(resource, date, pricing);
  const roomTotal = displayBookingTotalCents(resource, date, durationHours, pricing);
  const extrasQuote = quotePartyRoomAddons(partyRoomAddons, pricing);
  const roomSavings = resource.bookingType === "karaoke" ? bookingSavingsCents(resource, date, durationHours, pricing) : 0;
  const vipQuote = vipPackageRequestQuote(vipPackage, vipCatalog);
  const vipSpendRemainingCents = Math.max(
    0,
    vipCatalog.minimumSpendCents - vipQuote.spendSubtotalCents,
  );
  const vipSpendProgress = Math.min(
    100,
    (vipQuote.spendSubtotalCents / vipCatalog.minimumSpendCents) * 100,
  );
  const selectedFoodItems = vipPackage.foodItems ?? [];
  const orderedVipPlatters = useMemo(() => {
    const order = new Map(
      VIP_PLATTER_ORDER.map((code, index) => [code, index]),
    );
    return [...vipCatalog.platters].sort(
      (a, b) =>
        (order.get(a.code as (typeof VIP_PLATTER_ORDER)[number]) ?? 999) -
        (order.get(b.code as (typeof VIP_PLATTER_ORDER)[number]) ?? 999),
    );
  }, [vipCatalog.platters]);
  const vipFoodQuantity = selectedFoodItems.reduce(
    (total, item) => total + item.quantity,
    0,
  );
  const foodItemCanBeAdded = Boolean(
    foodItemToAdd &&
      vipFoodQuantity < 20 &&
      !selectedFoodItems.some((item) => item.code === foodItemToAdd),
  );
  const vipPackageReady =
    resource.bookingType !== "vip" ||
    vipSpendRemainingCents === 0;
  const drinkCardSelected = vipPackage.drinkCardCents > 0;
  const drinkCardQuantity = drinkCardSelected
    ? vipPackage.drinkCardCents / vipCatalog.drinkCardIncrementCents
    : 1;
  const maximumDrinkCardQuantity = Math.floor(
    vipCatalog.drinkCardMaximumCents / vipCatalog.drinkCardIncrementCents,
  );
  const vipPurchaseItems = [
    ...selectedFoodItems.flatMap((selection) => {
      const item = vipCatalog.platters.find(
        (catalogItem) => catalogItem.code === selection.code,
      );
      return item
        ? [
            {
              code: item.code,
              kind: "food" as const,
              label: item.label,
              unitPriceCents: item.unitPriceCents,
              quantity: selection.quantity,
              totalCents: item.unitPriceCents * selection.quantity,
            },
          ]
        : [];
    }),
    ...(vipPackage.dessertQuantity > 0
      ? [
          {
            code: vipCatalog.dessert.code,
            kind: "dessert" as const,
            label: vipCatalog.dessert.label,
            unitPriceCents: vipCatalog.dessert.unitPriceCents,
            quantity: vipPackage.dessertQuantity,
            totalCents:
              vipCatalog.dessert.unitPriceCents * vipPackage.dessertQuantity,
          },
        ]
      : []),
    ...(vipPackage.miniGolfQuantity > 0
      ? [
          {
            code: vipCatalog.miniGolf.code,
            kind: "miniGolf" as const,
            label: "Mini golf passes",
            unitPriceCents: vipCatalog.miniGolf.unitPriceCents,
            quantity: vipPackage.miniGolfQuantity,
            totalCents:
              vipCatalog.miniGolf.unitPriceCents *
              vipPackage.miniGolfQuantity,
          },
        ]
      : []),
    ...(drinkCardSelected
      ? [
          {
            code: "prepaid-drink-card",
            kind: "drinkCard" as const,
            label: `${formatMoney(vipCatalog.drinkCardIncrementCents)} prepaid drink card`,
            unitPriceCents: vipCatalog.drinkCardIncrementCents,
            quantity: drinkCardQuantity,
            totalCents: vipPackage.drinkCardCents,
          },
        ]
      : []),
  ];

  function handleContinue() {
    if (!selectedStartsAt) return;
    if (!vipPackageReady) return;
    setShowContact(true);
  }

  function submitSelectedBooking() {
    if (!selectedStartsAt) return;
    onSubmit({
      startsAt: selectedStartsAt,
      durationMinutes: Math.round(durationHours * 60),
      vipPackage: resource.bookingType === "vip" ? vipPackage : null,
      partyRoomAddons: resource.bookingType === "karaoke" ? partyRoomAddons : null,
    });
  }

  function handleSubmit() {
    if (resource.bookingType === "vip") {
      setShowVipPolicy(true);
      return;
    }
    submitSelectedBooking();
  }

  function updateVipPackage(patch: Partial<VipPackageRequest>) {
    setVipPackage((current) => ({ ...current, ...patch }));
  }

  function addFoodItem() {
    if (!foodItemCanBeAdded) return;
    const currentItems = vipPackage.foodItems ?? [];
    const existing = currentItems.find((item) => item.code === foodItemToAdd);
    const nextItems = existing
      ? currentItems.map((item) =>
          item.code === foodItemToAdd
            ? { ...item, quantity: Math.min(10, item.quantity + 1) }
            : item,
        )
      : [...currentItems, { code: foodItemToAdd, quantity: 1 }];
    updateVipPackage({ foodItems: nextItems });
    setFoodItemToAdd("");
  }

  function updateFoodQuantity(code: string, quantity: number) {
    updateVipPackage({
      foodItems: (vipPackage.foodItems ?? []).map((item) =>
        item.code === code ? { ...item, quantity } : item,
      ),
    });
  }

  function removeFoodItem(code: string) {
    updateVipPackage({
      foodItems: (vipPackage.foodItems ?? []).filter(
        (item) => item.code !== code,
      ),
    });
  }

  function removeVipPurchaseItem(kind: "dessert" | "miniGolf" | "drinkCard") {
    if (kind === "dessert") updateVipPackage({ dessertQuantity: 0 });
    if (kind === "miniGolf") updateVipPackage({ miniGolfQuantity: 0 });
    if (kind === "drinkCard") updateVipPackage({ drinkCardCents: 0 });
  }

  const timeSelector = (
    <>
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
                <span>{slot.available ? "Available" : "Booked"}</span>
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
    </>
  );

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
              loader={customerImageLoader}
              alt={resourcePublicName(resource)}
              fill
              sizes="(max-width: 800px) 100vw, 1100px"
              loading="eager"
            />
          ) : null}
        </div>
        <div className="customer-details-header-shade" />
        <div
          className={cn(
            "customer-details-header-body",
            resource.bookingType === "vip" &&
              "customer-details-header-body-vip",
          )}
        >
          <p className="customer-details-kicker">
            {resource.bookingType === "vip" ? "VIP section" : "Party room with karaoke"}
          </p>
          <h1>{resourcePublicName(resource)}</h1>
          <div className="customer-details-hero-meta">
            <span>
              <Users size={16} /> Up to {resource.capacityMax} adults
            </span>
            <span>
              <Clock3 size={16} /> {resource.bookingType === "vip"
                ? `${resource.minHours}-hour reservation`
                : `${resource.minHours}-${resource.maxHours} hours`}
            </span>
          </div>
          {resource.bookingType !== "vip" && (
            <p className="customer-details-hero-price">
              {formatMoney(roomTotal)} <span>for {durationHours} hour{durationHours === 1 ? "" : "s"} · {priceContext.replace(" /hour", "")}</span>
            </p>
          )}
        </div>
      </div>

      {resource.bookingType === "vip" && (
        <div className="customer-vip-free-callout">
          <div className="customer-vip-free-callout-inner">
            <div className="customer-vip-free-callout-intro">
              <div className="customer-vip-party-title">
                <strong>
                  <span>Your party</span>
                  <span className="customer-vip-party-accent">
                    starts here.
                  </span>
                </strong>
              </div>
              <p>Included with your VIP reservation:</p>
            </div>
            <ul>
              {VIP_PACKAGE_INCLUDED.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="customer-details-date-picker">
        <p className="customer-control-label">Choose your date</p>
        <CustomerDatePicker date={date} onChange={onDateChange} compact />
      </div>

      {resource.bookingType === "vip" && timeSelector}

      {resource.bookingType === "karaoke" && (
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
        </div>
      )}

      {resource.bookingType === "karaoke" && (
        <section className="party-room-duration-section" aria-labelledby="party-duration-heading">
          <h2 id="party-duration-heading">More time. Better value.</h2>
          <p>Two hours gives your group time to settle in, order food, and get everyone on the mic.</p>
          <fieldset className="party-room-durations">
            <legend>Choose your time · 3-hour maximum</legend>
            {durationOptions.map(hours => {
              const total = displayBookingTotalCents(resource, date, hours, pricing);
              const savings = bookingSavingsCents(resource, date, hours, pricing);
              return <label key={hours} className={cn("party-room-duration", hours === durationHours && "selected")}>
                <input type="radio" name={`duration-${resource.code}`} value={hours} checked={hours === durationHours}
                  onChange={() => setDurationHours(hours)} />
                <span className="party-room-duration-tag">{hours === 2 ? "Recommended for groups" : hours === 3 ? "Make a night of it" : "Quick sing"}</span>
                <strong>{hours} hour{hours === 1 ? "" : "s"}</strong>
                <span className="party-room-duration-price">{formatMoney(total)}</span>
                <span className="party-room-duration-saving">{savings > 0 ? `Save ${formatMoney(savings)}` : "Room rental"}</span>
              </label>;
            })}
          </fieldset>
          {roomSavings > 0 && <p className="party-room-savings">Save {formatMoney(roomSavings)} compared with {durationHours} separate one-hour bookings.</p>}
          {durationHours === 2 && <button type="button" className="party-room-third-hour" onClick={() => setDurationHours(3)}>
            <Plus size={16} aria-hidden /> Add a third hour for {formatMoney(displayBookingTotalCents(resource, date, 3, pricing) - roomTotal)}
          </button>}
          <div className="party-room-extras">
            <h3>A little extra for your party</h3>
            {([ ["bowlingPin", "Signable bowling pin", "A keepsake for your group", pricing.partyRoomExtras?.bowlingPinCents] ] as const).map(([key, label, detail, price]) => (
              <label key={key}>
                <input type="checkbox" checked={Boolean(partyRoomAddons[key])} disabled={price === undefined}
                  onChange={event => setPartyRoomAddons(current => ({ ...current, [key]: event.target.checked }))} />
                <span><strong>{label}</strong><small>{detail}</small></span>
                <span>{price === undefined ? "Price coming soon" : formatMoney(price)}</span>
              </label>
            ))}
            {extrasQuote.taxCents > 0 && <p>Extras tax: {formatMoney(extrasQuote.taxCents)}</p>}
          </div>
        </section>
      )}

      {resource.bookingType === "vip" && (
        <div className="customer-vip-builder">
          <div className="customer-vip-builder-heading">
            <div>
              <p className="customer-eyebrow">Build your package</p>
              <h2 className="customer-details-subhead">Make the night yours</h2>
            </div>
            <div className="customer-vip-spend-total">
              <span>
                Spend toward {formatMoney(vipCatalog.minimumSpendCents)} minimum
              </span>
              <strong>{formatMoney(vipQuote.spendSubtotalCents)}</strong>
            </div>
          </div>

          <div className="customer-vip-spend-meter" aria-live="polite">
            <span style={{ width: `${vipSpendProgress}%` }} />
          </div>
          <p
            className={cn(
              "customer-vip-spend-status",
              vipPackageReady && "ready",
            )}
          >
            {vipPackageReady
              ? "Minimum reached. Your VIP section is ready to reserve."
              : `Add ${formatMoney(vipSpendRemainingCents)} more to reach the ${formatMoney(vipCatalog.minimumSpendCents)} minimum.`}
          </p>
          <p className="customer-vip-fees-note">
            Choose any combination of available food platters. After adding an
            item, use its quantity controls to choose how many you want. A{" "}
            {Number((vipCatalog.gratuityBasisPoints / 100).toFixed(2))}% VIP
            gratuity is added at checkout and does not count toward the{" "}
            {formatMoney(vipCatalog.minimumSpendCents)} minimum. Your food will
            be ready at your VIP start time.
          </p>

          <div className="customer-vip-builder-grid">
            <div className="customer-vip-builder-control customer-vip-food-picker">
              <UtensilsCrossed size={19} aria-hidden="true" />
              <label>
                <span>Add food platters</span>
                <span className="customer-vip-select-wrap">
                  <select
                    value={foodItemToAdd}
                    onChange={(event) => setFoodItemToAdd(event.target.value)}
                  >
                    <option value="">Choose a food item</option>
                    {orderedVipPlatters.map((item) => (
                      <option value={item.code} key={item.code}>
                        {item.label} · Feeds 8 adults ·{" "}
                        {formatMoney(item.unitPriceCents)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} aria-hidden="true" />
                </span>
              </label>
              <button
                type="button"
                className="customer-vip-add-item"
                disabled={!foodItemCanBeAdded}
                onClick={addFoodItem}
              >
                <Plus size={17} aria-hidden="true" />
                Add item
              </button>
            </div>

            <div className="customer-vip-builder-control">
              <UtensilsCrossed size={19} aria-hidden="true" />
              <label>
                <span>Dessert platter</span>
                <span className="customer-vip-option-value">
                  {vipCatalog.dessert.label} · {formatMoney(vipCatalog.dessert.unitPriceCents)}
                </span>
              </label>
              <button
                type="button"
                className="customer-vip-add-item"
                disabled={vipPackage.dessertQuantity > 0}
                onClick={() => updateVipPackage({ dessertQuantity: 1 })}
              >
                <Plus size={17} aria-hidden="true" />
                Add item
              </button>
            </div>

            <div className="customer-vip-builder-control">
              <Flag size={19} aria-hidden="true" />
              <label>
                <span>Mini golf</span>
                <span className="customer-vip-option-value">
                  16 passes · {formatMoney(
                    VIP_MINI_GOLF_BUNDLE_QUANTITY *
                      vipCatalog.miniGolf.unitPriceCents,
                  )}
                </span>
              </label>
              <button
                type="button"
                className="customer-vip-add-item"
                disabled={vipPackage.miniGolfQuantity > 0}
                onClick={() =>
                  updateVipPackage({
                    miniGolfQuantity: VIP_MINI_GOLF_BUNDLE_QUANTITY,
                  })
                }
              >
                <Plus size={17} aria-hidden="true" />
                Add item
              </button>
            </div>

            <div className="customer-vip-builder-control">
              <CircleDollarSign size={19} aria-hidden="true" />
              <label>
                <span>Prepaid drink cards</span>
                <span className="customer-vip-option-value">
                  {formatMoney(vipCatalog.drinkCardIncrementCents)} card
                </span>
              </label>
              <button
                type="button"
                className="customer-vip-add-item"
                disabled={drinkCardSelected}
                onClick={() =>
                  updateVipPackage({
                    drinkCardCents: vipCatalog.drinkCardIncrementCents,
                  })
                }
              >
                <Plus size={17} aria-hidden="true" />
                Add item
              </button>
            </div>
          </div>

          <div className="customer-vip-purchase-list" aria-live="polite">
            <div className="customer-vip-purchase-heading">
              <strong>Your selections</strong>
              <span>{vipPurchaseItems.length} items</span>
            </div>
            {vipPurchaseItems.length === 0 ? (
              <p>Items you add will appear here.</p>
            ) : (
              <ul>
                {vipPurchaseItems.map((item) => (
                  <li className="customer-vip-order-row" key={item.code}>
                    <span>
                      <strong>{item.label}</strong>
                      <small>
                        {item.kind === "miniGolf"
                          ? "Fixed bundle of 16 passes"
                          : `${formatMoney(item.unitPriceCents)} each`}
                      </small>
                    </span>
                    {item.kind === "miniGolf" ? (
                      <strong className="customer-vip-fixed-quantity">Qty 16</strong>
                    ) : (
                      <div
                        className="customer-vip-food-stepper"
                        aria-label={`${item.label} quantity`}
                      >
                        <button
                          type="button"
                          disabled={item.quantity <= 1}
                          onClick={() => {
                            if (item.kind === "food") {
                              updateFoodQuantity(item.code, item.quantity - 1);
                            } else if (item.kind === "dessert") {
                              updateVipPackage({ dessertQuantity: item.quantity - 1 });
                            } else {
                              updateVipPackage({
                                drinkCardCents:
                                  (item.quantity - 1) *
                                  vipCatalog.drinkCardIncrementCents,
                              });
                            }
                          }}
                          aria-label={`Decrease ${item.label} quantity`}
                        >
                          <Minus size={16} aria-hidden="true" />
                        </button>
                        <strong>{item.quantity}</strong>
                        <button
                          type="button"
                          disabled={
                            item.kind === "food"
                              ? item.quantity >= Math.min(
                                  10,
                                  20 - (vipFoodQuantity - item.quantity),
                                )
                              : item.kind === "dessert"
                                ? item.quantity >= 10
                                : item.quantity >= maximumDrinkCardQuantity
                          }
                          onClick={() => {
                            if (item.kind === "food") {
                              updateFoodQuantity(item.code, item.quantity + 1);
                            } else if (item.kind === "dessert") {
                              updateVipPackage({ dessertQuantity: item.quantity + 1 });
                            } else {
                              updateVipPackage({
                                drinkCardCents:
                                  (item.quantity + 1) *
                                  vipCatalog.drinkCardIncrementCents,
                              });
                            }
                          }}
                          aria-label={`Increase ${item.label} quantity`}
                        >
                          <Plus size={16} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    <strong className="customer-vip-order-total">
                      {formatMoney(item.totalCents)}
                    </strong>
                    <button
                      type="button"
                      className="customer-vip-remove-food"
                      onClick={() =>
                        item.kind === "food"
                          ? removeFoodItem(item.code)
                          : removeVipPurchaseItem(item.kind)
                      }
                      aria-label={`Remove ${item.label}`}
                      title={`Remove ${item.label}`}
                    >
                      <Trash2 size={17} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {resource.bookingType === "karaoke" && timeSelector}

      {resource.bookingType === "karaoke" && (
        <div className="customer-reschedule-policy" role="note">
          <strong>Reservation change policy</strong>
          <span>
            Reservations are non-refundable. After payment, changes must be
            made through your confirmation link at least 24 hours before your
            scheduled start time. Changes are not available inside 24 hours.
          </span>
        </div>
      )}

      {showContact && (
        <div className="customer-contact-block">
          <h2 className="customer-details-subhead">Your information</h2>
          {selectedStartsAt && (
            <p className="customer-selected-booking">
              <strong>
                {resourcePublicName(resource)} · {new Intl.DateTimeFormat("en-US", {
                  timeZone: VENUE_TIMEZONE,
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                }).format(new Date(selectedStartsAt))} · {formatTimeRange(
                  selectedStartsAt,
                  new Date(new Date(selectedStartsAt).getTime() + durationHours * 3_600_000).toISOString(),
                )}
              </strong>
            </p>
          )}
          {isKioskBooking ? (
            <KioskContactFields
              values={{ name: guestName, email: guestEmail, phone: guestPhone }}
              onChange={{ name: onGuestNameChange, email: onGuestEmailChange, phone: onGuestPhoneChange }}
              disabled={submitting}
            />
          ) : (
            <>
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
            </>
          )}
          {resource.bookingType === "karaoke" && (
            <p className="customer-checkin-phone-reminder">
              <strong>Remember this phone number.</strong> Enter it on the
              karaoke check-in screen up to 5 minutes before your reservation,
              then tap Start my room. Your room will end at the scheduled
              reservation end time.
            </p>
          )}
        </div>
      )}

      {error && <p className="form-error">{error}</p>}

      {!showContact ? (
        <button
          type="button"
          className="customer-cta"
          disabled={
            !selectedStartsAt ||
            !vipPackageReady ||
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
          disabled={submitting || !selectedStartsAt || slotsLoading}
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
                  resource.bookingType === "vip"
                    ? vipQuote.totalCents
                    : roomTotal + extrasQuote.totalCents,
                )}
              </strong>
            </>
          )}
        </button>
      )}

      {showVipPolicy && (
        <div
          className="customer-vip-policy-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowVipPolicy(false);
          }}
        >
          <div
            className="customer-vip-policy-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vip-policy-title"
          >
            <p className="customer-eyebrow">Before you pay</p>
            <h2 id="vip-policy-title">VIP reservation policy</h2>
            <ul>
              <li>VIP reservations are non-refundable and cannot be cancelled.</li>
              <li>
                Reservations may be rescheduled at least 24 hours before the
                scheduled start time, subject to availability.
              </li>
              <li>
                Package selections and quantities are final once payment is
                completed and cannot be changed.
              </li>
              <li>Your food will be ready at your selected VIP start time.</li>
              <li>
                All ages are welcome Sunday through Thursday. Fridays and
                Saturdays are 21+ after 10:00 PM.
              </li>
            </ul>
            <div className="customer-vip-policy-actions">
              <button
                type="button"
                className="customer-vip-policy-back"
                onClick={() => setShowVipPolicy(false)}
              >
                Go back
              </button>
              <button
                type="button"
                className="customer-vip-policy-confirm"
                disabled={submitting}
                onClick={() => {
                  setShowVipPolicy(false);
                  submitSelectedBooking();
                }}
              >
                {submitting ? "Processing…" : "Agree & continue to payment"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
