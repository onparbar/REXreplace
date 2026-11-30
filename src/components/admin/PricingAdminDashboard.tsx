"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RESOURCES } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import {
  cloneVenuePricingConfig,
  KARAOKE_PRICING_CODES,
  type KaraokePricingCode,
  type VenuePricingConfig,
  type VenuePricingSnapshot,
} from "@/lib/pricing-config";

type Props = {
  initialSnapshot: VenuePricingSnapshot;
};

function centsFromInput(value: string): number {
  const dollars = Number(value);
  return Number.isFinite(dollars) ? Math.max(0, Math.round(dollars * 100)) : 0;
}

function basisPointsFromInput(value: string): number {
  const percent = Number(value);
  return Number.isFinite(percent) ? Math.max(0, Math.round(percent * 100)) : 0;
}

function MoneyField({
  label,
  cents,
  onChange,
}: {
  label: string;
  cents: number;
  onChange: (cents: number) => void;
}) {
  return (
    <label className="pricing-admin-field">
      <span>{label}</span>
      <span className="pricing-admin-money-input">
        <span aria-hidden="true">$</span>
        <input
          type="number"
          min="0"
          max="100000"
          step="0.01"
          value={cents / 100}
          onChange={(event) => onChange(centsFromInput(event.target.value))}
        />
      </span>
    </label>
  );
}

function PercentField({
  label,
  basisPoints,
  onChange,
}: {
  label: string;
  basisPoints: number;
  onChange: (basisPoints: number) => void;
}) {
  return (
    <label className="pricing-admin-field">
      <span>{label}</span>
      <span className="pricing-admin-percent-input">
        <input
          type="number"
          min="0"
          max="50"
          step="0.01"
          value={basisPoints / 100}
          onChange={(event) =>
            onChange(basisPointsFromInput(event.target.value))
          }
        />
        <span aria-hidden="true">%</span>
      </span>
    </label>
  );
}

export function PricingAdminDashboard({ initialSnapshot }: Props) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [draft, setDraft] = useState(() =>
    cloneVenuePricingConfig(initialSnapshot.config),
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const changed = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(snapshot.config),
    [draft, snapshot.config],
  );

  function updateKaraokeRoom(
    code: KaraokePricingCode,
    patch: Partial<VenuePricingConfig["karaoke"][KaraokePricingCode]>,
  ) {
    setDraft((current) => ({
      ...current,
      karaoke: {
        ...current.karaoke,
        [code]: { ...current.karaoke[code], ...patch },
      },
    }));
    setMessage(null);
  }

  function updateVip(patch: Partial<VenuePricingConfig["vip"]>) {
    setDraft((current) => ({
      ...current,
      vip: { ...current.vip, ...patch },
    }));
    setMessage(null);
  }

  function updatePlatter(code: string, unitPriceCents: number) {
    updateVip({
      platters: draft.vip.platters.map((item) =>
        item.code === code ? { ...item, unitPriceCents } : item,
      ),
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/pricing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: draft,
          expectedRevision: snapshot.revision,
        }),
      });
      const body = (await response.json()) as VenuePricingSnapshot & {
        error?: string;
      };
      if (!response.ok) {
        setError(body.error ?? "Could not save pricing");
        return;
      }
      const saved = {
        config: body.config,
        revision: body.revision,
        updatedAt: body.updatedAt,
      };
      setSnapshot(saved);
      setDraft(cloneVenuePricingConfig(saved.config));
      setMessage(
        "Saved. New website, kiosk, modification, add-time, and GoTab checkouts now use these prices.",
      );
    } catch {
      setError("Could not save pricing. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <main className="pricing-admin-page">
      <header className="pricing-admin-header">
        <div>
          <p className="pricing-admin-kicker">On Par Bookings</p>
          <h1>Pricing</h1>
          <p>
            Prices saved here become the source for every new customer and staff
            checkout.
          </p>
        </div>
        <button type="button" className="pricing-admin-text-button" onClick={signOut}>
          Sign out
        </button>
      </header>

      <div className="pricing-admin-notice">
        Existing paid reservations and payment links already created keep their
        original price. Changes apply to newly generated quotes and links.
      </div>

      <section className="pricing-admin-section">
        <div className="pricing-admin-section-heading">
          <div>
            <h2>Party rooms with karaoke</h2>
            <p>1-3 hour room totals. Longer bookings use the package price, not hourly multiplication.</p>
          </div>
        </div>
        <label className="pricing-admin-field">
          <span><input type="checkbox" checked={Boolean(draft.sundayUsesWeekendRates)}
            onChange={event => setDraft(current => ({ ...current, sundayUsesWeekendRates: event.target.checked }))} /> Use weekend prices on Sunday</span>
        </label>
        <div className="pricing-admin-table-wrap">
          <table className="pricing-admin-table">
            <thead>
              <tr>
                <th>Room</th>
                <th>{draft.sundayUsesWeekendRates ? "Mon-Thu" : "Sun-Thu"}</th>
                <th>{draft.sundayUsesWeekendRates ? "Fri-Sun" : "Fri-Sat"}</th>
              </tr>
            </thead>
            <tbody>
              {KARAOKE_PRICING_CODES.map((code) => {
                const room = RESOURCES.find((resource) => resource.code === code);
                const prices = draft.karaoke[code];
                return (
                  <tr key={code}>
                    <th>{room?.name ?? code}</th>
                    <td>
                      <MoneyField
                        label={`${room?.name ?? code} weekday 1 hour`}
                        cents={prices.weekdayHourlyCents}
                        onChange={(weekdayHourlyCents) =>
                          updateKaraokeRoom(code, { weekdayHourlyCents,
                            ...(prices.weekdayTotalsCents && { weekdayTotalsCents: [weekdayHourlyCents, prices.weekdayTotalsCents[1], prices.weekdayTotalsCents[2]] }) })
                        }
                      />
                      {prices.weekdayTotalsCents && [1, 2].map(index => <MoneyField key={index}
                        label={`Weekday ${index + 1} hours total`} cents={prices.weekdayTotalsCents![index]}
                        onChange={amount => { const totals = [...prices.weekdayTotalsCents!] as [number, number, number]; totals[index] = amount; updateKaraokeRoom(code, { weekdayTotalsCents: totals }); }} />)}
                    </td>
                    <td>
                      <MoneyField
                        label={`${room?.name ?? code} weekend 1 hour`}
                        cents={prices.weekendHourlyCents}
                        onChange={(weekendHourlyCents) =>
                          updateKaraokeRoom(code, { weekendHourlyCents,
                            ...(prices.weekendTotalsCents && { weekendTotalsCents: [weekendHourlyCents, prices.weekendTotalsCents[1], prices.weekendTotalsCents[2]] }) })
                        }
                      />
                      {prices.weekendTotalsCents && [1, 2].map(index => <MoneyField key={index}
                        label={`Weekend ${index + 1} hours total`} cents={prices.weekendTotalsCents![index]}
                        onChange={amount => { const totals = [...prices.weekendTotalsCents!] as [number, number, number]; totals[index] = amount; updateKaraokeRoom(code, { weekendTotalsCents: totals }); }} />)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pricing-admin-section">
        <div className="pricing-admin-section-heading">
          <div>
            <h2>VIP package</h2>
            <p>Minimum spend, fees, food, and activity pricing.</p>
          </div>
          <strong>{formatMoney(draft.vip.minimumSpendCents)} minimum</strong>
        </div>
        <div className="pricing-admin-grid pricing-admin-grid-three">
          <MoneyField
            label="Minimum spend"
            cents={draft.vip.minimumSpendCents}
            onChange={(minimumSpendCents) => updateVip({ minimumSpendCents })}
          />
          <PercentField
            label="Sales tax"
            basisPoints={draft.vip.salesTaxBasisPoints}
            onChange={(salesTaxBasisPoints) => updateVip({ salesTaxBasisPoints })}
          />
          <PercentField
            label="Gratuity"
            basisPoints={draft.vip.gratuityBasisPoints}
            onChange={(gratuityBasisPoints) => updateVip({ gratuityBasisPoints })}
          />
        </div>

        <h3 className="pricing-admin-subheading">Food platters</h3>
        <div className="pricing-admin-grid">
          {draft.vip.platters.map((item) => (
            <MoneyField
              key={item.code}
              label={`${item.label} (feeds 8)`}
              cents={item.unitPriceCents}
              onChange={(unitPriceCents) =>
                updatePlatter(item.code, unitPriceCents)
              }
            />
          ))}
          <MoneyField
            label={draft.vip.dessert.label}
            cents={draft.vip.dessert.unitPriceCents}
            onChange={(unitPriceCents) =>
              updateVip({
                dessert: { ...draft.vip.dessert, unitPriceCents },
              })
            }
          />
        </div>

        <h3 className="pricing-admin-subheading">Activities and cards</h3>
        <div className="pricing-admin-grid">
          <MoneyField
            label="Mini golf per pass (16-pass bundle)"
            cents={draft.vip.miniGolf.unitPriceCents}
            onChange={(unitPriceCents) =>
              updateVip({
                miniGolf: { ...draft.vip.miniGolf, unitPriceCents },
              })
            }
          />
          <div className="pricing-admin-readonly-value">
            <span>Prepaid drink card denomination</span>
            <strong>{formatMoney(draft.vip.drinkCardIncrementCents)}</strong>
            <small>Fixed to preserve already-booked VIP packages.</small>
          </div>
        </div>
      </section>

      <footer className="pricing-admin-actions">
        <div>
          {error && <p className="pricing-admin-error">{error}</p>}
          {message && <p className="pricing-admin-success">{message}</p>}
          {!error && !message && (
            <p>
              {snapshot.updatedAt
                ? `Last saved ${new Date(snapshot.updatedAt).toLocaleString()}`
                : "Using the original production prices"}
            </p>
          )}
        </div>
        <button
          type="button"
          className="pricing-admin-secondary-button"
          disabled={!changed || saving}
          onClick={() => {
            setDraft(cloneVenuePricingConfig(snapshot.config));
            setError(null);
            setMessage(null);
          }}
        >
          Discard changes
        </button>
        <button
          type="button"
          className="pricing-admin-save-button"
          disabled={!changed || saving}
          onClick={save}
        >
          {saving ? "Saving..." : "Save pricing"}
        </button>
      </footer>
    </main>
  );
}
