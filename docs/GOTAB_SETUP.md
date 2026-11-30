# GoTab setup for On Par Reservations

Product and spot UUIDs are **discovered automatically** from the GoTab API by matching room names (Disco Inferno, Gem Room, VIP Large, etc.). Manual JSON is optional for overrides only.

Same API credentials as **Connectsalessupa** can be reused.

---

## Core required env vars

| Variable | Purpose |
|----------|---------|
| `GOTAB_LOCATION_UUID` or `LOCATION_UUID` | Your venue |
| `GO_TAB_API_ACCESS_KEY` | API access id |
| `GO_TAB_API_ACCESS_SECRET` | API secret |

For the additional signed webhook path, set `GOTAB_WEBHOOK_SECRET`. The webhook
secret is not the API access secret. When webhook endpoint access is enabled,
generate a strong random value, store the same value in GoTab's Integration
Dashboard and the deployment environment, and never expose it in browser code.

Checkout links are returned in GoTab lite mode so guests see the focused
pay-in-full screen. The app also appends the guest phone and a post-payment
return. By default the return performs an authoritative GoTab payment sync,
sends the confirmation once, and redirects to `/payment-confirmed`. Website
checkout opens GoTab without sending a duplicate payment-link SMS. Kiosk
checkout still sends the link because the guest must pay on their phone.

Reconciliation uses the original checkout tab (`gotab_deposit_tab_uuid`, or the
linked tab for older records), never a guest-name/room match. Unlinked records
require exact confirmation metadata; ambiguous matches are not fulfilled.
Neither paid nor unpaid sync results may replace another checkout's linkage.
Expiry cancellation uses that same original checkout ID.

All new payment links first pass through `/api/gotab/checkout`, which rejects
the link after the durable 10-minute hold deadline. The scheduled reconciliation
checks GoTab before expiring an unpaid hold, then sends one expiration text that
returns the guest to current availability. This path works even before GoTab
enables webhook management for the location. To force a different GoTab return,
set:

```env
GOTAB_CHECKOUT_REDIRECT_URL=https://onparbookings.com/api/gotab/return?id={id}&token={token}
```

The redirect URL supports `{id}`, `{token}`, and `{confirmationCode}` placeholders.

---

## How auto-discovery works

1. Fetches all **products** and **spots** from GoTab GraphQL
2. Matches each karaoke/VIP room to the best product + spot by name
3. Finds **deposit** product/spot by keywords (`deposit`, `reservation`, `rex`, etc.)
4. Caches the map for 1 hour

### Debug / inspect the map

```bash
curl --cookie "onpar_staff_session=<SIGNED_SESSION>" \
  https://onparbookings.com/api/gotab/catalog
curl --cookie "onpar_staff_session=<SIGNED_SESSION>" \
  "https://onparbookings.com/api/gotab/catalog?refresh=1"
```

Response includes matched rooms, confidence scores, and anything that did not match.

### Optional overrides

Only if auto-match gets a room wrong:

```env
GOTAB_PRODUCT_MAP_JSON={"DI":{"productUuid":"...","spotUuid":"..."}}
GOTAB_DEPOSIT_SPOT_UUID=...
```

---

## Webhooks

Register in GoTab Integration Dashboard:

`https://onparbookings.com/api/webhooks/gotab`

The minimum required event is `CLOSE_TAB`. The app validates the raw-body
HMAC in `X-GoTab-Signature`, verifies the location UUID, and processes duplicate
deliveries idempotently. GoTab retries non-2xx responses, so configure the secret
before enabling the endpoint. After configuration, the staff-protected
`/api/gotab/status` response must report `hasWebhookSecret: true`.

---

## Manual sync

The staff dashboard performs a signed-cookie-protected sync when it loads and at
a conservative background interval. Staff can also refresh the selected day.

Or:

```bash
curl -X POST \
  --cookie "onpar_staff_session=<SIGNED_SESSION>" \
  "http://localhost:3000/api/gotab/sync?day=2026-06-04"
```

---

## Everything else (not GoTab)

| Need | What to provide |
|------|-----------------|
| **Supabase** | URL + anon + service role keys; run all migrations through `005` |
| **Deploy URL** | `https://onparbookings.com` |
| **Staff login** | Individual PINs in `STAFF_EMPLOYEE_PIN_ROSTER_JSON` and `STAFF_AUTH_SECRET`; signed employee sessions, with sign-out on the staff dashboard |
| **Guest phone** | Recommended on booking — GoTab tabs need phone |
