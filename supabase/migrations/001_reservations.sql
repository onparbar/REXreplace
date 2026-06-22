-- On Par reservations (Karaoke + VIP) — run in Supabase SQL Editor

create type booking_type as enum ('karaoke', 'vip');
create type reservation_status as enum (
  'pending_payment',
  'confirmed',
  'checked_in',
  'completed',
  'cancelled',
  'no_show'
);
create type payment_status as enum ('pending', 'paid', 'venue_pending');

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  booking_type booking_type not null,
  capacity_max int not null,
  capacity_min int not null default 1,
  min_duration_hours numeric(4,2) not null default 1,
  max_duration_hours numeric(4,2) not null default 6,
  hourly_rate_cents int not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  confirmation_code text not null unique,
  resource_code text not null references public.resources(code),
  booking_type booking_type not null,
  guest_name text not null,
  guest_email text,
  guest_phone text,
  party_size int not null check (party_size >= 1),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  duration_minutes int not null check (duration_minutes > 0),
  price_cents int not null default 0,
  payment_status payment_status not null default 'pending',
  status reservation_status not null default 'pending_payment',
  notes text,
  gotab_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table public.singa_sessions (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  session_code text not null,
  duration_minutes int not null check (duration_minutes > 0),
  activated_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index reservations_starts_at_idx on public.reservations (starts_at);
create index reservations_resource_starts_idx on public.reservations (resource_code, starts_at);
create index singa_sessions_reservation_idx on public.singa_sessions (reservation_id, created_at desc);

create or replace function public.set_reservations_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger reservations_updated_at
  before update on public.reservations
  for each row execute function public.set_reservations_updated_at();

-- Seed rooms (matches REX host calendar + public booking names)
insert into public.resources (code, name, booking_type, capacity_max, min_duration_hours, max_duration_hours, hourly_rate_cents, sort_order) values
  ('DI', 'Disco Inferno', 'karaoke', 16, 1, 6, 3900, 10),
  ('GR', 'The Gem Room', 'karaoke', 18, 1, 6, 3900, 20),
  ('OR', 'The Ocean Room', 'karaoke', 14, 1, 6, 3500, 30),
  ('P', 'The Prime', 'karaoke', 14, 1, 6, 3500, 40),
  ('RR', 'Royal Room', 'karaoke', 9, 1, 6, 3500, 50),
  ('VIPL', 'VIP Large', 'vip', 16, 2, 4, 11250, 60),
  ('VIPS', 'VIP Small', 'vip', 16, 2, 4, 11250, 70);

alter publication supabase_realtime add table public.reservations;

alter table public.reservations enable row level security;
alter table public.resources enable row level security;
alter table public.singa_sessions enable row level security;

-- MVP: open policies (no staff login yet — tighten before public production URL)
create policy "reservations_select" on public.reservations for select using (true);
create policy "reservations_insert" on public.reservations for insert with check (true);
create policy "reservations_update" on public.reservations for update using (true);

create policy "resources_select" on public.resources for select using (true);

create policy "singa_select" on public.singa_sessions for select using (true);
create policy "singa_insert" on public.singa_sessions for insert with check (true);
