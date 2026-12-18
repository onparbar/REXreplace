# Google Ads Room Purchase Tracking

## Configuration

- Google Ads destination: `AW-17029963522/r7j-CIy6-MsdEIK-wrg_`.
- Five party rooms: Disco Inferno, Gem, Ocean, Prime, Royal.
- Direct Google tag only; no marketing-site GTM container and no GA4 purchase import.
- Linker is set before this integration's first Ads config, with `domains: ['onparbar.com']` and `accept_incoming: true`.
- The booking page already preserves incoming query parameters during room/date navigation. HTTPS redirects retain the original query too. `_gl` is never decoded, validated, or rewritten by tracking code; Google handles it. Google's expiration/validation rules still apply.

## Consent And Privacy

No existing advertising CMP was present. A small booking-page consent prompt now offers equally available decline/allow choices and an Ad privacy control to change them. No Google script is loaded before permission. A preference is stored for 180 days, or only in memory when storage is blocked. Global Privacy Control overrides permission. Booking and transactional SMS consent are independent.

Live measurement runs only at `https://onparbookings.com`, on ordinary customer booking and confirmation pages. Staff/admin, modification pages, kiosks, localhost, and preview domains do not initialize tracking. Local tests use mock tags; they never send Google purchases.

Google receives only the conversion destination, discounted room subtotal in USD, and the opaque reservation ID. Page URLs sent to Google omit query strings/access tokens, referrers are suppressed, and enhanced conversions/personalization are not enabled. The script request also suppresses its referrer.

## Payment Verification

The confirmation page's `payment=complete` flag is **not** trusted as proof. With consent, a separate read-only POST to `/api/ads/room-receipt` authenticates the reservation token, checks the saved booking, and queries its original GoTab checkout tab. It requires a closed tab, a sufficient tab total, and sufficient successful payment amounts. A closed unpaid/voided tab alone is insufficient. No payment or reservation updates happen in this endpoint.

The value uses the saved checkout amount, subtracting the saved extras total including extras tax. Current karaoke room prices have no separate room tax/gratuity. If that pricing structure changes later, update this projection before enabling the new charges. The calculation never uses current catalog prices. Malformed/missing snapshots fail closed.

VIPs, REX imports, staff entries, cancellations, unpaid carts, extensions and reservation replacements are excluded. This tracks the initial room purchase, not subsequent adjustment payments. A failed tracking call never prevents payment, confirmation, SMS, or room operation.

`reportRoomBooking` deduplicates calls within a page session. A reload reuses the same reservation ID, allowing Google Ads to deduplicate the same conversion action. Browser-only tracking cannot guarantee measurement when someone declines consent, blocks Google, or never returns from checkout. It is not a substitute for the payment ledger.

## Ads Team Handoff

1. Confirm this Ads account and conversion action belong to On Par; the supplied ID does not prove account ownership.
2. Use Tag Assistant on the main customer page. Decline first: no Google tag should load. Allow: verify the Ads ID and linker configuration, without making a test purchase.
3. Verify `_gl` survives the marketing-site handoff. Google, not this app, validates its contents.
4. For the next legitimate paid room booking, reconcile the room-only discounted value and opaque reservation ID. No guest information is required. Reloading should retain the same transaction ID, not create another counted purchase.
5. Keep this purchase action primary if it is used for bidding; do not also import the same transaction as a second primary GA4 conversion. Those Ads account settings are outside the booking code and must be checked in Google Ads.

## Verification And Rollback

Mock tests: `npx vitest run tests/room-ads.test.ts tests/room-ads-api.test.ts`. They cover all five rooms, prices/extras, declined consent, cancellation, failed/unpaid/partial payment, wrong tab/token, forged confirmation flags, reload IDs, tag reuse/linker order, and provider failure.

To disable all measurement without touching booking logic, make `roomAdsEnabled` return false and deploy, or roll back this tracking-only release. No database migration, new credential, or Google Ads API key is needed. No tests should be sent to the production Ads destination.
