# On Par VIP Prep API

This read-only API lets EventHost import paid On Par VIP reservations and the food quantities needed for kitchen prep.

## Connection

- Endpoint: `https://rexreplace.vercel.app/api/vip-prep`
- Method: `GET`
- Authentication: `Authorization: Bearer <TOKEN>`
- Date format: `YYYY-MM-DD`
- Venue timezone: `America/New_York`
- Maximum range: 31 days
- Default range: today through the following seven days

The bearer token is supplied separately. Keep it server-side and do not place it in browser code or a public repository.

## Request

```bash
curl --request GET \
  'https://rexreplace.vercel.app/api/vip-prep?from=2026-08-11&to=2026-08-18' \
  --header 'Authorization: Bearer <TOKEN>'
```

## Response

```json
{
  "from": "2026-08-11",
  "to": "2026-08-18",
  "timeZone": "America/New_York",
  "generatedAt": "2026-08-11T18:00:00.000Z",
  "reservationCount": 1,
  "reservations": [
    {
      "id": "reservation-uuid",
      "confirmationCode": "VIPL-1234567",
      "operatingDate": "2026-08-15",
      "resource": { "code": "VIPL", "name": "VIP 2" },
      "eventName": "Taylor Smith VIP",
      "guestName": "Taylor Smith",
      "partySize": 16,
      "startAt": "2026-08-15T22:00:00.000Z",
      "endAt": "2026-08-16T00:00:00.000Z",
      "status": "confirmed",
      "package": {
        "minimumSpendCents": 50000,
        "spendSubtotalCents": 50400,
        "taxableSubtotalCents": 36000,
        "salesTaxCents": 2430,
        "gratuityCents": 10080,
        "totalCents": 62910
      },
      "foodPrep": [
        {
          "code": "wings",
          "label": "Wings",
          "quantity": 2,
          "unitPriceCents": 12000,
          "totalCents": 24000
        }
      ],
      "extras": [],
      "updatedAt": "2026-08-11T17:55:00.000Z"
    }
  ],
  "kitchenPrep": [
    {
      "operatingDate": "2026-08-15",
      "items": [
        {
          "code": "wings",
          "label": "Wings",
          "quantity": 2,
          "reservationCount": 1
        }
      ]
    }
  ]
}
```

All monetary values are integer cents. `foodPrep` contains platter and dessert quantities for one reservation. `kitchenPrep` aggregates those quantities by operating date. `extras` contains non-kitchen selections such as mini golf and prepaid drink cards.

If a guest adds the same platter more than once, `foodPrep` returns one row for that item with the quantities combined.

Resource mapping matches the EventHost schedule identifiers:

- `VIPS` = `private-room-vip-1`
- `VIPL` = `private-room-vip-2`

Only paid VIP reservations in `confirmed` or `checked_in` status are returned. Pending, canceled, unpaid, karaoke, and external EventHost blocks are excluded. Phone numbers and email addresses are intentionally omitted.

## Recommended Import

1. Poll the current operating day through the next seven days every 5-15 minutes.
2. Upsert events using `reservations[].id` as the stable external identifier.
3. Use `updatedAt` to detect changes.
4. Remove a previously imported event if its ID is no longer returned for the requested range.
5. Use `foodPrep` for reservation detail and `kitchenPrep` for daily production totals.

## Paid Package Additions

Guests may add VIP package items only while their reservation is more than 24 hours away. They cannot remove an existing item or change the VIP section, date, or time. The API does not expose an unpaid addition:

1. The guest chooses additional package items from the signed modification link in the confirmation text.
2. GoTab charges only for the additions, plus the tax and gratuity attributable to those additions.
3. The current paid package remains in the feed while checkout is pending. After GoTab confirms payment, the original reservation is updated in place.
4. The reservation keeps the same `id`, while `updatedAt`, `package`, `foodPrep`, `extras`, and the affected `kitchenPrep` totals update.

EventHost should continue to upsert on `reservations[].id` and refresh any record whose `updatedAt` changed. This updates an existing kitchen prep entry without creating a duplicate event. If an add-on payment is abandoned or fails, the API data remains unchanged.

## Status Codes

- `200`: Request succeeded.
- `400`: Invalid date or a range longer than 31 days.
- `401`: Bearer token is missing or invalid.
- `503`: The API token is not configured.
