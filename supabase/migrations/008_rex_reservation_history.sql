-- Isolated archive: no operational reservation, payment, or Singa triggers.
begin;

create table if not exists public.rex_reservation_history (
  reservation_number text primary key,
  resource_code text,
  booking_type text check (booking_type in ('karaoke', 'vip')),
  guest_name text not null,
  guest_email text,
  guest_phone text,
  phone_digits text not null,
  party_size integer check (party_size >= 0),
  reservation_day date not null,
  created_day date not null,
  starts_at timestamptz not null,
  booked_at timestamptz not null,
  source_status text not null,
  payment_method text,
  total_paid_cents bigint,
  refunds_cents bigint,
  balance_due_cents bigint,
  net_revenue_cents bigint,
  grand_total_cents bigint,
  history_eligible boolean not null,
  source_records jsonb not null check (jsonb_typeof(source_records) = 'array' and jsonb_array_length(source_records) > 0),
  source_sha256 text not null,
  imported_at timestamptz not null default now(),
  check (not history_eligible or (
    resource_code is not null and booking_type is not null and source_status = 'ok'
    and total_paid_cents is not null and refunds_cents is not null and balance_due_cents is not null
    and total_paid_cents > 0 and refunds_cents = 0 and balance_due_cents = 0
  ))
);

create index if not exists rex_history_reservation_day_idx
  on public.rex_reservation_history (reservation_day, reservation_number);
create index if not exists rex_history_created_day_idx
  on public.rex_reservation_history (created_day, reservation_number);

alter table public.rex_reservation_history enable row level security;
revoke all on public.rex_reservation_history from anon, authenticated;
grant all on public.rex_reservation_history to service_role;

commit;
