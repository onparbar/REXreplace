"use client";

import {
  CircleDollarSign,
  Flag,
  Plus,
  ShoppingBag,
  UtensilsCrossed,
} from "lucide-react";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/format";
import {
  VIP_MINI_GOLF_BUNDLE_QUANTITY,
  buildVipPackageIncrease,
  vipPackageToRequest,
  type VipCatalog,
  type VipFoodSelection,
  type VipPackage,
  type VipPackageRequest,
} from "@/lib/vip-package";

type Props = {
  reservationId: string;
  token: string;
  catalog: VipCatalog;
  currentPackage: VipPackage;
};

const PLATTER_ORDER = [
  "chicken-tenders",
  "mozzarella-sticks",
  "tater-kegs",
  "wings",
  "fry-platters",
] as const;

function itemKey(category: string, code: string) {
  return `${category}:${code}`;
}

export function VipAddonModification({
  reservationId,
  token,
  catalog,
  currentPackage,
}: Props) {
  const [request, setRequest] = useState<VipPackageRequest>(() =>
    vipPackageToRequest(currentPackage),
  );
  const [foodToAdd, setFoodToAdd] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const orderedPlatters = useMemo(
    () =>
      [...catalog.platters].sort((a, b) => {
        const aIndex = PLATTER_ORDER.indexOf(
          a.code as (typeof PLATTER_ORDER)[number],
        );
        const bIndex = PLATTER_ORDER.indexOf(
          b.code as (typeof PLATTER_ORDER)[number],
        );
        return (aIndex < 0 ? 999 : aIndex) - (bIndex < 0 ? 999 : bIndex);
      }),
    [catalog.platters],
  );
  const currentQuantities = useMemo(
    () =>
      new Map(
        currentPackage.items.map((item) => [
          itemKey(item.category, item.code),
          item.quantity,
        ]),
      ),
    [currentPackage.items],
  );
  const increase = useMemo(() => {
    try {
      return buildVipPackageIncrease(currentPackage, request, catalog);
    } catch {
      return null;
    }
  }, [catalog, currentPackage, request]);
  const displayedPackage = increase?.package ?? currentPackage;
  const foodQuantity = (request.foodItems ?? []).reduce(
    (total, item) => total + item.quantity,
    0,
  );
  const maximumDrinkCardQuantity = Math.floor(
    catalog.drinkCardMaximumCents / catalog.drinkCardIncrementCents,
  );

  function updateFoodItems(updater: (items: VipFoodSelection[]) => VipFoodSelection[]) {
    setRequest((current) => ({
      ...current,
      foodItems: updater(current.foodItems ?? []),
    }));
    setError(null);
  }

  function addFood(code: string) {
    if (!code || foodQuantity >= 20) return;
    updateFoodItems((items) => {
      const existing = items.find((item) => item.code === code);
      return existing
        ? items.map((item) =>
            item.code === code
              ? { ...item, quantity: Math.min(10, item.quantity + 1) }
              : item,
          )
        : [...items, { code, quantity: 1 }];
    });
    setFoodToAdd("");
  }

  function increaseItem(category: string, code: string) {
    if (category === "platter") {
      addFood(code);
      return;
    }
    setRequest((current) => {
      if (category === "dessert") {
        return {
          ...current,
          dessertQuantity: Math.min(10, current.dessertQuantity + 1),
        };
      }
      if (category === "drink_card") {
        return {
          ...current,
          drinkCardCents: Math.min(
            catalog.drinkCardMaximumCents,
            current.drinkCardCents + catalog.drinkCardIncrementCents,
          ),
        };
      }
      return current;
    });
    setError(null);
  }

  function canIncreaseItem(category: string, code: string) {
    if (category === "platter") {
      const itemQuantity =
        request.foodItems?.find((item) => item.code === code)?.quantity ?? 0;
      return (
        catalog.platters.some((item) => item.code === code) &&
        foodQuantity < 20 &&
        itemQuantity < 10
      );
    }
    if (category === "dessert") return request.dessertQuantity < 10;
    if (category === "drink_card") {
      return (
        request.drinkCardCents / catalog.drinkCardIncrementCents <
        maximumDrinkCardQuantity
      );
    }
    return false;
  }

  async function continueToPayment() {
    if (!increase) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/reservations/${reservationId}/modify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, vipPackage: request }),
        },
      );
      const body = (await response.json()) as {
        error?: string;
        payUrl?: string | null;
      };
      if (!response.ok) {
        setError(body.error ?? "Could not prepare the VIP add-on payment.");
        return;
      }
      if (!body.payUrl) {
        setError("GoTab did not return a payment link. Please try again.");
        return;
      }
      window.location.assign(body.payUrl);
    } catch {
      setError("Could not prepare the VIP add-on payment. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modify-vip-addons">
      <div className="modify-vip-lock-note">
        <strong>Add to this VIP package</strong>
        <span>
          Your VIP section, date, and time stay exactly the same. Existing
          selections are locked and cannot be reduced or removed.
        </span>
      </div>

      <section className="modify-vip-add-panel">
        <div className="modify-step-heading">
          <ShoppingBag size={19} />
          <div>
            <span>Available additions</span>
            <h2>Choose more for your group</h2>
          </div>
        </div>

        <div className="modify-vip-add-actions">
          <div className="modify-vip-add-action">
            <UtensilsCrossed size={19} aria-hidden="true" />
            <label>
              <span>Food platter</span>
              <select
                value={foodToAdd}
                onChange={(event) => setFoodToAdd(event.target.value)}
              >
                <option value="">Choose a platter</option>
                {orderedPlatters.map((item) => (
                  <option value={item.code} key={item.code}>
                    {item.label} · Feeds 8 · {formatMoney(item.unitPriceCents)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!foodToAdd || foodQuantity >= 20}
              onClick={() => addFood(foodToAdd)}
            >
              <Plus size={16} /> Add item
            </button>
          </div>

          <div className="modify-vip-add-action">
            <UtensilsCrossed size={19} aria-hidden="true" />
            <div>
              <strong>Dessert platter</strong>
              <span>{formatMoney(catalog.dessert.unitPriceCents)} each</span>
            </div>
            <button
              type="button"
              disabled={request.dessertQuantity >= 10}
              onClick={() => increaseItem("dessert", catalog.dessert.code)}
            >
              <Plus size={16} /> Add item
            </button>
          </div>

          <div className="modify-vip-add-action">
            <Flag size={19} aria-hidden="true" />
            <div>
              <strong>Mini golf</strong>
              <span>
                16 passes · {formatMoney(
                  catalog.miniGolf.unitPriceCents *
                    VIP_MINI_GOLF_BUNDLE_QUANTITY,
                )}
              </span>
            </div>
            <button
              type="button"
              disabled={request.miniGolfQuantity > 0}
              onClick={() => {
                setRequest((current) => ({
                  ...current,
                  miniGolfQuantity: VIP_MINI_GOLF_BUNDLE_QUANTITY,
                }));
                setError(null);
              }}
            >
              <Plus size={16} /> Add item
            </button>
          </div>

          <div className="modify-vip-add-action">
            <CircleDollarSign size={19} aria-hidden="true" />
            <div>
              <strong>Prepaid drink card</strong>
              <span>{formatMoney(catalog.drinkCardIncrementCents)} each</span>
            </div>
            <button
              type="button"
              disabled={
                request.drinkCardCents / catalog.drinkCardIncrementCents >=
                maximumDrinkCardQuantity
              }
              onClick={() => increaseItem("drink_card", "prepaid-drink-card")}
            >
              <Plus size={16} /> Add item
            </button>
          </div>
        </div>
      </section>

      <section className="modify-vip-package-list">
        <div className="modify-step-heading">
          <ShoppingBag size={19} />
          <div>
            <span>Your package</span>
            <h2>Current items and additions</h2>
          </div>
        </div>
        <ul>
          {displayedPackage.items.map((item) => {
            const currentQuantity =
              currentQuantities.get(itemKey(item.category, item.code)) ?? 0;
            const addedQuantity = item.quantity - currentQuantity;
            const canIncrease =
              item.category === "platter" ||
              item.category === "dessert" ||
              item.category === "drink_card";
            return (
              <li key={itemKey(item.category, item.code)}>
                <div>
                  <strong>{item.label}</strong>
                  <span>
                    {currentQuantity > 0 ? `${currentQuantity} already booked` : "New item"}
                    {addedQuantity > 0 ? ` · adding ${addedQuantity}` : ""}
                  </span>
                </div>
                <strong>Qty {item.quantity}</strong>
                {canIncrease ? (
                  <button
                    type="button"
                    aria-label={`Add another ${item.label}`}
                    disabled={!canIncreaseItem(item.category, item.code)}
                    onClick={() => increaseItem(item.category, item.code)}
                  >
                    <Plus size={16} />
                  </button>
                ) : (
                  <span className="modify-vip-fixed">Fixed</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <div className="modify-vip-payment-summary">
        <div>
          <span>Added items</span>
          <strong>{formatMoney(increase?.addedSpendCents ?? 0)}</strong>
        </div>
        <div>
          <span>Sales tax on taxable additions</span>
          <strong>{formatMoney(increase?.addedSalesTaxCents ?? 0)}</strong>
        </div>
        <div>
          <span>
            {Number((catalog.gratuityBasisPoints / 100).toFixed(2))}% VIP
            gratuity on additions
          </span>
          <strong>{formatMoney(increase?.addedGratuityCents ?? 0)}</strong>
        </div>
        <div className="total">
          <span>Additional amount due</span>
          <strong>{formatMoney(increase?.additionalAmountCents ?? 0)}</strong>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      <button
        type="button"
        className="customer-cta"
        disabled={!increase || saving}
        onClick={continueToPayment}
      >
        {saving
          ? "Preparing GoTab payment..."
          : increase
            ? `Continue to pay ${formatMoney(increase.additionalAmountCents)}`
            : "Add an item to continue"}
      </button>
      <p className="modify-vip-payment-note">
        Your added items update the VIP kitchen-prep order only after GoTab
        confirms payment.
      </p>
    </div>
  );
}
