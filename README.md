# On Par Reservations

Customer karaoke and VIP booking, front-desk check-in, a staff room calendar,
GoTab payment reconciliation, EventHost conflict imports, Twilio confirmations,
and Singa room activation for On Par Entertainment.

## Local development

```bash
npm install
npm run dev
```

- Customer booking: `http://localhost:3000/`
- Front-desk kiosk: `http://localhost:3000/checkin`
- Dedicated buy kiosk: `http://localhost:3000/buy`
- Staff dashboard: `http://localhost:3000/staff`

Run the full verification suite with `npm run check`.

## Cloudflare production

- Customer booking: `https://onparbookings.com`
- Front-desk kiosk: `https://onparbookings.com/checkin`
- Dedicated buy kiosk: `https://onparbookings.com/buy`
- Staff dashboard: `https://onparbookings.com/staff`
- Worker fallback URL: `https://onpar-bookings.derek-668.workers.dev`

The check-in kiosk opens with a large lime prepaid check-in button; the buy kiosk
opens with a cyan purchase button. Buy-kiosk bookings keep the existing SMS
payment flow. `/buy/rooms` lists the next available one-hour karaoke slots,
soonest first, with no sorting toggles. Room choices carry the suggested
time into the normal booking form; **More times and rooms** opens the full catalog.
Booking forms return to `/buy/rooms`, and completed link-sent screens return to
`/buy`. No room starts until paid check-in.

Plain HTTP requests to the custom domain are permanently redirected to the
same path and query string over HTTPS at the Worker entry point.

OpenNext builds the Next.js app for Cloudflare Workers. Use
`npm run build:cloudflare` for a production artifact,
`npm run preview:cloudflare` for a local workerd smoke test, and
`npm run deploy:cloudflare` to publish. Runtime credentials must be added with
Cloudflare secrets; `.dev.vars`, `.env`, and `.env.local` are local-only and
must not be committed.

The public Supabase check is `/api/health/supabase`; the GoTab, Singa,
reservations, and room-status checks require a valid staff session. A healthy
Singa check reports five mapped devices without exposing their identifiers.

Cloudflare is the only production application backend. The root `vercel.json`
deliberately disables the Next.js build on Vercel. Old Vercel page URLs redirect
to the same path on `onparbookings.com`; API calls from already-open old tabs
proxy to Cloudflare without cross-origin browser redirects. No booking functions,
provider credentials, or separate cleaning logic run in the legacy deployment.
Use the Cloudflare URLs on all kiosks and staff devices. Do not roll Vercel back
to an old application deployment: that would reintroduce a second writer.

## Database

Set the Supabase URL, public key, and service-role key, then run every SQL file
in `supabase/migrations` in filename order. New installs may start from
`supabase/setup-all.sql` and then apply the remaining migrations in order.
Apply `023_room_cleaning_buffer.sql` before deploying the 15-minute availability
rules so booking locks and the checkout page agree.

- Public Supabase clients can read room metadata only.
- Guest PII, reservations, Singa sessions, and webhook events are server-only.
- Reservation writes are serialized per room to prevent simultaneous checkout
  collisions while preserving the 15-minute cleaning buffer.

## Production flows

| Area | Status |
|------|--------|
| Customer karaoke and VIP checkout | Ready |
| EventHost/Tripleseat conflict blocking | Ready; fails closed if unavailable |
| Staff PIN and protected staff APIs | Ready |
| Front-desk phone check-in | Ready |
| Singa guest code and staff timer control | Ready |
| GoTab checkout and authenticated staff sync | Ready |
| Payment confirmation on GoTab return | Ready; performs authoritative GoTab sync |
| Signed GoTab webhook confirmation | Pending `GOTAB_WEBHOOK_SECRET`; return/sync reconciliation remains active |
| Twilio booking and modification texts | Ready |
| VIP prep feed for EventHost | Ready |

## Launch checklist

1. Run `npm run check` and `npm audit --omit=dev`.
2. Confirm migrations `004_production_hardening.sql` and
   `005_atomic_reservations.sql` are installed.
3. Set all production environment variables listed in `.env.example`.
4. Configure the GoTab `CLOSE_TAB` webhook at
   `https://onparbookings.com/api/webhooks/gotab` and set
   `GOTAB_WEBHOOK_SECRET`, as described in
   [docs/GOTAB_SETUP.md](docs/GOTAB_SETUP.md).
5. Confirm `/api/health/supabase`, staff login, EventHost schedule health,
   GoTab catalog, and Singa room-status reads.
6. Confirm a weekday karaoke quote, a Friday/Saturday karaoke quote, and a VIP
   quote before publishing. Production checkout always charges the calculated
   amount.

## Integration docs

- [GoTab setup](docs/GOTAB_SETUP.md)
- [VIP prep API](docs/VIP_PREP_API.md)
- [Staff iPhone cleaning alerts](docs/STAFF_IPHONE_PUSH.md)
