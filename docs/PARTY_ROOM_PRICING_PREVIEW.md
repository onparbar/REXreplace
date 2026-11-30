# Party Room Pricing

Source: Daniel's November 27, 2026 email, pricing PDF, capacity follow-up, and design concept. Derek confirmed Sunday uses weekend rates, approved the $29 signable bowling pin, and removed the karaoke dessert extra.

## Room Totals

| Rooms | Mon-Thu 1h | 2h | 3h | Fri-Sun 1h | 2h | 3h |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Royal, Prime | $45 | $70 | $102 | $89 | $138 | $185 |
| Ocean, Disco, Gem | $49 | $78 | $99 | $99 | $158 | $199 |

- New karaoke bookings: 1-3 whole hours; customer default: 2 hours.
- Two hours is recommended for groups, not claimed to be the lowest hourly rate. Savings compare the package total against separate one-hour bookings at that date's rate.
- Royal capacity: 10 adults; Prime: 14; Ocean and Disco: 16; Gem: 18.
- Customer wording emphasizes party rooms with karaoke. VIP pricing, packages, and staff VIP durations are unchanged.
- Optional signable bowling pin: $29 plus applicable sales tax (6.75% currently; $30.96 including tax). No karaoke dessert extra is offered or accepted by checkout. The existing VIP dessert item is unchanged.

## Preview Isolation

The ignored `.env.development.local` enables `NEXT_PUBLIC_PARTY_ROOM_PRICING_PREVIEW=1`. It only takes effect with `NODE_ENV=development`.

- `/api/pricing` uses `PARTY_ROOM_PREVIEW_PRICING`, bypassing saved production pricing.
- Admin pricing saves are in memory for this local process; they never update Supabase and reset on restart.
- Customer checkout and customer reservation modifications are blocked before writes/payment creation. No live GoTab payment was created to test these changes; provider payloads are tested with mocks.
- Existing records and third-party availability can still be read. This is NOT a full sandbox for staff controls, check-in, cleaning, or other administrative actions; do not use those actions against live guests during preview.
- These protections only apply to the local development preview; production uses the persisted pricing configuration and real checkout.

## Connected Pricing

Duration totals feed customer quotes, staff paid-block quotes, modification differences, kiosk room suggestions, and add-time checkout amounts. Existing paid reservations are not repriced. Positive modification differences are charged; cheaper changes do not refund previous payments.

For the new tiered pricing, guest extensions charge the updated whole-booking rental total minus the rental amount already paid (excluding separately purchased extras). The combined booking cannot exceed 3 hours. Venue closing times, EventHost conflicts, customer reservations, and the 20-minute cleaning buffer remain enforced by existing availability checks. Manager adjustments to an existing external Singa timer retain their previous limits; these are not new guest bookings.

Legacy pricing records without duration tiers continue to load. Previously issued extension metadata remains readable for reconciliation, including historical longer bookings.

If an older reservation already paid enough to cover the longer package, kiosk extension directs the guest to staff rather than creating an invalid $0 payment link. No automatic refund is issued.

## Production Release

1. Run tests, lint, TypeScript, and the Cloudflare build, then deploy the reviewed code.
2. Run `node scripts/publish-party-room-pricing.mjs` to review the proposed pricing without writes. Run again with `--apply` only for an approved release. It preserves current VIP pricing, backs up the old configuration under ignored `.data/pricing-releases`, adds a normal pricing revision, and verifies the saved revision. Node 22.18+ supports the shared TypeScript configuration import.
3. Verify `/api/pricing` on the production hostname plus customer, kiosk, and staff pricing displays. Deploying code alone does not activate the development preview prices.
4. Existing paid reservations, including longer legacy reservations, are not shortened, cancelled, or repriced by this release.
