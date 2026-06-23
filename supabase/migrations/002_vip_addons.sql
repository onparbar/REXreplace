-- VIP add-on and booking kind (walk-in vs event vs online)
alter table public.reservations
  add column if not exists vip_addon text,
  add column if not exists vip_booking_kind text;

comment on column public.reservations.vip_addon is 'drink_card | mini_golf_tokens';
comment on column public.reservations.vip_booking_kind is 'online | walk_in | event';
