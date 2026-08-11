-- Remove the original MVP policies that exposed guest PII and write access to
-- the public Supabase key. Server routes use the service role and bypass RLS.
begin;

alter table public.reservations enable row level security;
alter table public.singa_sessions enable row level security;
alter table public.gotab_webhook_events enable row level security;

drop policy if exists "reservations_select" on public.reservations;
drop policy if exists "reservations_insert" on public.reservations;
drop policy if exists "reservations_update" on public.reservations;
drop policy if exists "reservations_delete" on public.reservations;

drop policy if exists "singa_select" on public.singa_sessions;
drop policy if exists "singa_insert" on public.singa_sessions;
drop policy if exists "singa_update" on public.singa_sessions;
drop policy if exists "singa_delete" on public.singa_sessions;

drop policy if exists "gotab_webhooks_select" on public.gotab_webhook_events;
drop policy if exists "gotab_webhooks_insert" on public.gotab_webhook_events;
drop policy if exists "gotab_webhooks_update" on public.gotab_webhook_events;
drop policy if exists "gotab_webhooks_delete" on public.gotab_webhook_events;

commit;
