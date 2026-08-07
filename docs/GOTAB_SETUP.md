# GoTab setup for On Par Reservations

Product and spot UUIDs are **discovered automatically** from the GoTab API by matching room names (Disco Inferno, Gem Room, VIP Large, etc.). Manual JSON is optional for overrides only.

Same API credentials as **Connectsalessupa** can be reused.

---

## Required env vars (only these)

| Variable | Purpose |
|----------|---------|
| `GOTAB_LOCATION_UUID` or `LOCATION_UUID` | Your venue |
| `GO_TAB_API_ACCESS_KEY` | API access id |
| `GO_TAB_API_ACCESS_SECRET` | API secret |

Optional: `GOTAB_WEBHOOK_SECRET` for webhook signature verification.

Checkout links are returned in GoTab lite mode so guests see the focused
pay-in-full screen. The app also appends the guest phone and a post-payment
redirect. By default the redirect goes to `/checkin` on `NEXT_PUBLIC_APP_URL`
or the current request host. To force a specific confirmation page, set:

```env
GOTAB_CHECKOUT_REDIRECT_URL=https://your-app.vercel.app/checkin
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
curl http://localhost:3000/api/gotab/catalog
curl "http://localhost:3000/api/gotab/catalog?refresh=1"   # bypass cache
curl -X POST http://localhost:3000/api/gotab/catalog         # refresh cache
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

`https://YOUR_DOMAIN/api/webhooks/gotab`

Events: `CLOSE_TAB`, `ORDER_PLACED`, `ITEM_ADDED`, `OPEN_TAB`

---

## Manual sync

Dashboard → open reservation → **Sync GoTab for this day**

Or:

```bash
curl -X POST "http://localhost:3000/api/gotab/sync?day=2026-06-04"
```

---

## Everything else (not GoTab)

| Need | What to provide |
|------|-----------------|
| **Supabase** | URL + anon + service role keys; run migrations `001` + `002` |
| **Deploy URL** | For webhooks and staff bookmark |
| **Staff login** | When ready (PIN like Facilities Checklist) |
| **Guest phone** | Recommended on booking — GoTab tabs need phone |
