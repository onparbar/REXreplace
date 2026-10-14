# Karaoke Schedule API

Read-only staff calendar feed. No staff login required; use the separately supplied key.

```bash
curl 'https://onparbookings.com/api/karaoke-schedule' \
  -H 'Authorization: Bearer YOUR_API_KEY'
```

- Defaults to today in `America/New_York`. Optional: `?date=2026-10-14`.
- Returns all five karaoke rooms: `code`, `name`, `capacity`, and `bookings`.
- Each booking has `id`, `title`, `startsAt`, `endsAt`, `partySize`, `status`, and `source` (`booking` or `eventhost`). Times are ISO UTC; display them in the response's `timeZone`.
- After-midnight bookings remain grouped with the prior venue operating day.
- Includes paid customer/staff bookings and EventHost blocks, including Big Show. Excludes VIPs, unpaid/cancelled/no-show bookings, and completed extension-payment duplicates.
- This is the scheduled calendar, not hardware-confirmed Singa occupancy. It does not call Singa or start/stop rooms.
- `complete: false` means EventHost data is stale, unavailable, or unconfigured. Do not interpret an empty schedule as confirmed availability. This is not a booking-availability endpoint.
- Poll at most once per minute. Keep the key server-side, not in browser JavaScript or URLs.
- Responses: `200` data, `401` missing/wrong key, `400` invalid date, `503` unconfigured/database unavailable. Write methods return `405`.

Host configuration: `KARAOKE_SCHEDULE_API_TOKEN`. Rotate by replacing that secret and giving the reader the new key. The key cannot access staff controls or payment APIs.
