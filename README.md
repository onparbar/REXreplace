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
- Staff dashboard: `http://localhost:3000/staff`

Run the full verification suite with `npm run check`.

## Cloudflare production

- Customer and kiosk URL: `https://onparbookings.com`
- Staff dashboard: `https://onparbookings.com/staff`
- Worker fallback URL: `https://onpar-bookings.derek-668.workers.dev`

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

## Database

Set the Supabase URL, public key, and service-role key, then run every SQL file
in `supabase/migrations` in filename order. New installs may start from
`supabase/setup-all.sql` and then apply migrations `004` and `005`.

- Public Supabase clients can read room metadata only.
- Guest PII, reservations, Singa sessions, and webhook events are server-only.
- Reservation writes are serialized per room to prevent simultaneous checkout
  collisions. The October 22 draft uses actual entertainment intervals, allowing
  back-to-back karaoke/VIP bookings; seating-only setup/cleanup stays in Event Host.

The October 22 buffer policy requires
`20261022171618_entertainment_seating_only_buffers.sql` with the matching app.
This migration is prepared and locally tested, not applied to a hosted database.
Compare the existing schema/history first and apply only reviewed pending changes;
do not replay historical migrations or setup SQL on an existing deployment.
The migration updates existing per-room RPCs and transfer guards while retaining
locks, optimistic versions, service-only access and physical cleaning acknowledgments.
It does not enable shared cross-application claims. See Event Host PR #4 for that
separate integration and its baseline, source and writer-cutover requirements.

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
## Event Host interval evidence

The imported schedule now retains `sourceSnapshots` separately from its display
reservations. `/api/reservations` exposes these as `scheduleSourceSnapshots`.
Each source snapshot keeps the original requested dates, complete allocation
projection and evidence envelope, including upstream timestamps and receipt ID.
Cache hits and failed refreshes keep those original values. A recently fetched
mirror is not proof of a recent successful Tripleseat read. Missing or malformed
envelopes yield no source snapshot.

Leave `ENTERTAINMENT_INTERVAL_EVIDENCE=false` until Event Host's version 2
interval migration and authenticated responses are verified. Setting it to
`true` requests `coverage=interval`; it does not activate shared claims or change
the existing booking policy. Consumers must validate the original envelope's
coverage, issues and clocks before making any availability decision. Multiple
date chunks retain separate snapshots; do not substitute the filtered room list
for the complete source allocation list.

Verification: `npm run check`. The focused evidence tests are
`tests/entertainment-source-evidence.test.ts` and
`tests/entertainment-schedule-refresh.test.ts`.
