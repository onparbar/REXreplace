-- Opt-in only, outside the migration runner. No invitation is issued by this file.
-- Provision one row with the approved Rex number, SHA-256 of a random private
-- token and an expiry. Never put the raw token or guest details in source.
begin;
create table if not exists public.royal_rebooking (
  singleton boolean primary key default true check (singleton),
  source_number text not null references public.rex_reservation_history(reservation_number),
  token_hash text not null check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  -- Do not release this claim if staff later cancel or delete the new block.
  redeemed_id uuid
);
alter table public.royal_rebooking enable row level security;
revoke all on public.royal_rebooking from public, anon, authenticated;
grant select on public.royal_rebooking to service_role;

create or replace function public.redeem_royal_rebooking(
  p_hash text, p_room text, p_start timestamptz, p_code text, p_pricing_revision uuid
) returns public.reservations language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  ticket public.royal_rebooking;
  original public.rex_reservation_history;
  booking public.reservations;
begin
  select * into ticket from public.royal_rebooking where token_hash = p_hash for update;
  if not found or ticket.redeemed_id is not null or ticket.expires_at <= clock_timestamp() then
    raise exception 'invitation_unavailable';
  end if;
  select * into original from public.rex_reservation_history
    where reservation_number = ticket.source_number and history_eligible and booking_type = 'karaoke'
      and resource_code = 'RR' and reservation_day = date '2026-05-02'
      and starts_at = timestamptz '2026-05-02 22:00:00-04' and total_paid_cents = 7142
      and refunds_cents = 0 and balance_due_cents = 0 and source_status = 'ok'
      and nullif(trim(guest_phone), '') is not null for share;
  if not found then raise exception 'invitation_unavailable'; end if;
  if p_start is null or p_start < clock_timestamp() + interval '24 hours'
    or not exists (select 1 from public.resources where code = p_room and is_active
      and booking_type = 'karaoke' and original.party_size between capacity_min and capacity_max)
    then raise exception 'selection_unavailable'; end if;

  -- The server checks the room price, operating hours and fresh EventHost feed.
  -- Refuse an out-of-date quote between that check and the local inventory lock.
  if p_pricing_revision is null or p_pricing_revision is distinct from (
    select id from public.gotab_webhook_events
    where event_type = 'venue_pricing_config_v1' and target_id = 'onpar-pricing'
    order by created_at desc limit 1
  ) then raise exception 'selection_unavailable'; end if;

  booking := public.create_reservation_with_staff_notes(jsonb_build_object(
    'confirmation_code', p_code, 'reservation_token', gen_random_uuid(),
    'resource_code', p_room, 'booking_type', 'karaoke',
    'guest_name', original.guest_name, 'guest_phone', original.guest_phone,
    'party_size', original.party_size, 'starts_at', p_start,
    'ends_at', p_start + interval '1 hour', 'duration_minutes', 60,
    'price_cents', 0, 'payment_status', 'paid', 'status', 'confirmed',
    'gotab_sync_status', 'rex_replacement',
    'staff_notes', 'One-time replacement for prepaid Royal Room, May 2, 2026 (Rex ' ||
      original.reservation_number || '). No new charge.'
  ));
  update public.royal_rebooking set redeemed_id = booking.id where singleton;
  return booking;
end $$;
revoke all on function public.redeem_royal_rebooking(text,text,timestamptz,text,uuid)
  from public, anon, authenticated;
grant execute on function public.redeem_royal_rebooking(text,text,timestamptz,text,uuid) to service_role;
commit;
