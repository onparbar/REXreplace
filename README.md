# On Par Reservations (REX replacement)

Karaoke and VIP booking for **On Par Entertainment**, with a staff timeline calendar, live updates via Supabase, and **Singa** room activation at check-in.

## Quick start (demo — no database)

```bash
npm install
npm run dev
```

- Home: http://localhost:3000  
- Staff calendar: http://localhost:3000/dashboard (includes sample Disco Inferno booking)  
- Public booking: http://localhost:3000/book  

## Supabase (live sync across devices)

1. Create a project at [supabase.com](https://supabase.com).
2. Run `supabase/migrations/001_reservations.sql` in the SQL Editor.
3. In **Database → Replication**, confirm `reservations` is on the realtime publication.
4. Copy `.env.example` → `.env.local` and set URL + anon key (and service role key for API routes).

## Features (MVP)

| Area | Status |
|------|--------|
| Host timeline (REX-style by room) | Done |
| Filters: Karaoke / VIP, payment, search | Done |
| Public booking (karaoke + VIP rooms) | Done |
| Singa: code + activate room duration | Done (karaoke rooms) |
| GoTab checkout webhooks | Planned |
| Staff login | Not yet (dashboard is open) |

## Rooms (from REX)

Karaoke: Disco Inferno, Gem, Ocean, Prime, Royal.  
VIP: VIP Large, VIP Small.

## Security note

There is **no staff login** yet. Do not deploy the dashboard to a public URL until you add PIN or auth (see Facilities Checklist pattern).

## GoTab sync

See **[docs/GOTAB_SETUP.md](docs/GOTAB_SETUP.md)** — only API keys needed; **product/spot map is auto-discovered** from GoTab.

- **Inspect map:** `GET /api/gotab/catalog`
- **Webhook:** `POST /api/webhooks/gotab`
- **Manual sync:** Staff calendar → **Sync GoTab for this day**
