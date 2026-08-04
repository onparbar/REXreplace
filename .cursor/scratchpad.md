# REX Replace — Reservations Dashboard (Karaoke + VIP + Singa + GoTab)

## Background and Motivation

On Par currently uses **REX** (reservewithrex.com) for:

- **Karaoke** and **VIP** reservations
- **Check-in** to karaoke rooms with **Singa** (staff generates a code; guest enters it on the iPad to start the session)
- **GoTab** integration (guest adds karaoke room to cart, pays, payment shows in ops)

REX is buggy and hard to use—especially **filtering what guests selected** (e.g. VIP: mini golf tokens vs prepaid drink card). We want a replacement that:

1. Shows a **staff calendar** of who bought / when / which room or VIP package
2. Lets **guests purchase** online and appear on that calendar **in real time** (same pattern as Facilities Checklist: Supabase + Realtime)
3. Supports **check-in** with **Singa session code** generation for karaoke rooms
4. Integrates with **GoTab** for payment (reuse patterns from Connectsalessupa GoTab GraphQL client where possible)
5. Improves **filters and clarity** for add-ons and booking types vs REX

**Workspace:** `/Users/derekpethel/Desktop/REXreplace` — Next.js 16 app (demo mode + optional Supabase)

**Related prior work:** `~/onpar-agents/departments/rex-agent/` (research, MVP spec, schema draft, static prototype). That work was **karaoke-first**; this project explicitly includes **VIP + Singa + add-on filtering**.

**Reference app pattern:** `~/Desktop/FacilitiesChecklist` — Next.js + Supabase, public submit flow, manager dashboard with **Supabase Realtime** (`postgres_changes` on table).

---

## Key Challenges and Analysis

| Area | Challenge | Approach |
|------|-----------|----------|
| Real-time ops view | Staff need instant updates when someone books | Supabase Realtime on `reservations` (same as Facilities Checklist `issues`) |
| Double booking | REX bugs often around inventory | Deterministic holds + state machine (`draft` → `pending_payment` → `confirmed`); DB constraints on resource + time overlap |
| VIP add-ons | Hard to see mini golf vs drink card in REX | Structured `addons` catalog + `reservation_items`; dashboard **filter chips** by `booking_type` and `addon_code` |
| GoTab | API/webhook details not fully verified in rex-agent research | Payment **adapter interface**; fake adapter for dev; production GoTab behind env flag; webhook store + idempotency |
| Singa | No supported public API for Karaoke Box timers | Kiosk/staff check-in creates or records a 4-char Singa code for remaining reservation time; app stores the session timer locally |
| Scope | Full Rex clone is too large | MVP: calendar + booking + check-in + codes + GoTab path + filters; defer marketing, loyalty, multi-franchise |

### What REX does (from research — not copying UI)

- Host calendar by resource/bay, booking IDs, guest counts
- Packages + add-ons on public booking
- GoTab: sync reservations, tabs at check-in
- Reporting with date/venue filters

### What we improve

- **Always-visible** add-on badges on calendar cards and detail panel
- **Multi-filter bar**: date, type (Karaoke / VIP), room, status, payment status, add-on (mini golf tokens, drink card, etc.)
- **Single source of truth** in Postgres with audit log (REX state bugs → explicit state machine)
- **Realtime** instead of manual refresh

---

## High-level Task Breakdown

Each task has success criteria the Executor can verify before asking Derek to confirm completion.

### Phase 0 — Discovery & setup

- [x] **0.1** Screenshots received (public booking, host timeline, reservations list, reports). Room inventory documented below.
- [x] **0.2** **Singa:** auto-generate 4-char codes at booking via Singa API; staff panel for manual override / Singa Admin activate.
- [x] **0.3** **GoTab:** auto product map from catalog; deposit tabs at booking; sync on dashboard load.
- [x] **0.4** Scaffold Next.js app in REXreplace. *Success: `npm run build` passes.*

### Derek decisions (2026-06-04)

| Topic | Decision |
|-------|----------|
| VIP add-ons | **No separate VIP add-on choices** for MVP — VIP is room + time only |
| Singa | **Code at check-in only**; guest checks in by email at the karaoke desk kiosk, and staff can enter a code from Singa Admin if automation is unavailable |
| GoTab | Guests can pay **both** at online booking and at venue |
| Staff auth | **None for now** — dashboard is open (add PIN/auth before public URL) |

### Room inventory (from REX screenshots)

**Karaoke** (1–6 hrs unless noted): Disco Inferno (16, $39/hr), Gem Room (18, $39), Ocean Room (14, $35), The Prime (14, $35), Royal Room (9, $35).

**VIP** (2–4 hrs, $112.50/hr): Public labels VIP 1 / VIP 2; host calendar **VIP Large (VIPL)** / **VIP Small (VIPS)**.

**Host calendar also shows bowling L1–L5** — out of MVP scope unless requested later.

### Phase 1 — Data model & auth

- [ ] **1.1** Supabase migrations: `venues`, `resources` (karaoke rooms), `packages`, `addons`, `package_addons`, `reservations`, `reservation_items`, `blocked_times`, `audit_events`, `singa_sessions` (code, room_id, reservation_id, expires_at). *Success: SQL runs in Supabase; Realtime enabled on `reservations`.*
- [ ] **1.2** Staff auth: PIN or Supabase auth for `/dashboard` (mirror Facilities Checklist `MANAGER_PIN` or email allowlist). *Success: unauthenticated users cannot see dashboard.*
- [ ] **1.3** Seed data: karaoke rooms, VIP package types, add-ons (`mini_golf_tokens`, `prepaid_drink_card`, etc.). *Success: seed script or SQL inserts documented.*

### Phase 2 — Staff dashboard (core)

- [ ] **2.1** Calendar view (month/week/day) colored by `booking_type` (karaoke | vip). *Success: shows confirmed bookings for selected date.*
- [ ] **2.2** Filter bar: type, room, status, payment, add-on multi-select. *Success: filtering reduces visible events correctly in manual test.*
- [ ] **2.3** Reservation detail drawer: guest, time, package, **add-on chips**, payment/GoTab ref, status timeline, audit log. *Success: all fields visible for one test reservation.*
- [ ] **2.4** Realtime subscription on `reservations`. *Success: new row from another browser/tab appears without refresh.*
- [ ] **2.5** Check-in action → status `checked_in` + generate **Singa code** (display large, copy button). *Success: code stored in `singa_sessions` and shown once per check-in.*

### Phase 3 — Public booking

- [ ] **3.1** Public flow: pick type (Karaoke / VIP) → date/time → package → add-ons → contact → review. *Success: creates `pending_payment` reservation with hold.*
- [ ] **3.2** Fake payment adapter (dev): confirm → `confirmed`. *Success: booking appears on dashboard within seconds.*
- [ ] **3.3** Availability API: no double-book; respect `blocked_times`. *Success: automated test or manual attempt to book same slot fails.*

### Phase 4 — GoTab integration

- [ ] **4.1** GoTab adapter module (from Connectsalessupa patterns): OAuth + GraphQL checkout/tab references. *Success: sandbox or documented stub stores `gotab_reference` on reservation.*
- [ ] **4.2** Webhook endpoint: store envelope, verify signature when configured, idempotent state updates. *Success: duplicate webhook does not double-confirm.*
- [ ] **4.3** Payment status on dashboard (paid / pending / mismatch). *Success: filter by payment status works.*

### Phase 5 — Polish & launch

- [ ] **5.1** Mobile-friendly dashboard for floor staff. *Success: usable on phone width.*
- [ ] **5.2** Deploy Vercel + env vars doc (`.env.example`). *Success: production URL loads dashboard with PIN.*
- [ ] **5.3** Runbook: daily ops (check-in, Singa code, GoTab mismatch). *Success: README for non-technical staff.*

---

## Project Status Board

- [x] Phase 0 — Discovery & setup (except GoTab SKU mapping)
- [x] Phase 1 — Data model (SQL migration + demo store; auth skipped per Derek)
- [x] Phase 2 — Staff dashboard (timeline, filters, Singa panel) — **needs Derek manual test**
- [x] Phase 3 — Public booking (`/book` → GoTab pay redirect → email/text check-in instructions; no Singa code until check-in)
- [x] Phase 4 — GoTab (auto-map, deposit tabs, sync, webhooks)
- [x] Phase 5 partial — **Supabase wired globally** (2026-06-23): env resolution, shared admin client, venue-timezone queries, realtime on reservations + singa_sessions, health check at `/api/health/supabase`. Connected to `ghqwwpgcxlbbezfrtzgn` — 0 reservations in DB.
- [ ] Phase 5 — Polish & launch (service role key optional, Resend live, staff auth, Vercel)

**Current focus (2026-06-22):** Customer booking UI redesigned to match REX package page — no "Book a room" landing; direct package selection at `/` with `?venue=...&date=...&guests=...#Karaoke%20Rooms` URL pattern. Staff at `/staff`.

**GitHub:** `Derekonpar/REXreplace` (private recommended until staff auth added)

---

## Executor's Feedback or Assistance Requests

1. **Book flow:** `/book` → Book & pay ($1 test) → GoTab redirect → receipt + kiosk check-in instructions (outbox at `/dev/emails`).
2. **Calendar:** Navigate to **booking date** (not always today). Demo bookings persist in `.data/demo-reservations.json`.
3. **GoTab $1 tests:** Real charges to On Par merchant account; void unused tabs in GoTab Manager.
4. **Env:** See `.env.example` — Singa + GoTab configured; Resend placeholder → use `EMAIL_DEV_OUTBOX=true`.
5. **Security:** No staff login — keep repo private / do not deploy dashboard publicly until PIN added.
6. **Customer UI (2026-06-22):** `/` shows REX-style package picker. `/book` redirects to `/`.
7. **Singa check-in (2026-06-22):** Codes generated at staff/check-in kiosk for **remaining booking time** (late arrival = shorter code). Not emailed at booking. Staff `/staff` has **Live rooms** panel with ticking countdown, ±15 min, and Turn off. Reservation panel has same controls.
8. **Supabase (2026-06-23):** `.env` fixed — `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` from publishable key. Health: `GET /api/health/supabase` → `connected: true`. Staff toolbar shows **Live — synced globally via Supabase** when configured. Run `003_realtime_singa.sql` in Supabase SQL editor if live room timers don't update across devices. Optional: add real `SUPABASE_SERVICE_ROLE_KEY` from dashboard Settings → API.
9. **Next:** Derek manual test on `/staff` + customer booking; real Resend key; remove `BOOKING_TEST_AMOUNT_CENTS`.

---

## Lessons

- Reuse Facilities Checklist Supabase Realtime hook pattern (`useIssues` → `useReservations`).
- Reuse Connectsalessupa `lib/gotab/` for OAuth/GraphQL when wiring payments.
- Do not clone Rex UI/content; build narrower On Par–specific flows.
- Include debug-friendly status labels in UI (payment state, hold expiry, last webhook).
- **Singa codes** are created at **check-in** for **minutes remaining until booking end** — not at online booking. iPad expects **4 characters**. Treat Singa code creation as an Admin/workaround path, not a supported public API contract.
- **Kiosk flow:** guest enters email at the karaoke desk. If a paid matching karaoke booking is inside the check-in window, the kiosk starts it and shows/texts the iPad code. If no current booking exists, the kiosk sends them into booking with their email prefilled; payment must complete before a code can be generated.
- Adjusting time (+/- 15 min) issues a **new** Singa code; guest re-enters on iPad. Turn off marks session ended in app; may still need Singa Admin stop on iPad.
- Demo mode must persist to disk (`.data/`) or bookings vanish on server restart.
- GoTab payment happens on **today's fiscal day** — sync must match pending reservations against today's tabs, not only booking date.
- Calendar day filter must use **America/New_York** venue timezone, not UTC date slice.
- `RESEND_API_KEY=re_...` placeholder is invalid — use `EMAIL_DEV_OUTBOX=true` for local email testing.
- Supabase env aliases: `SUPABASE_PROJECT_ID` + `SUPABASE_PUBLISHABLE_KEY` work if `NEXT_PUBLIC_*` vars missing. Never put project URL in `SUPABASE_SERVICE_ROLE_KEY`.

---

## Open Questions for Derek

1. How many **karaoke rooms** and **VIP bays/slots**? Names for calendar columns?
2. Exact **VIP add-ons** at launch (mini golf tokens, prepaid drink card, others)?
3. **Singa:** code format, expiry, one code per room per session?
4. **GoTab:** pay at booking vs pay at venue? Existing `LOCATION_UUID` / API keys from Connectsalessupa?
5. **Auth:** shared staff PIN (like Facilities) or email login?
6. **Pay before confirm** required, or staff can mark unpaid/manual?
7. Should public booking URL be **embedded in GoTab** or standalone link like REX?
