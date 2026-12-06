begin;

create table if not exists public.reservation_day_rollout (
  id boolean primary key default true check (id),
  activated_at timestamptz not null default now()
);
insert into public.reservation_day_rollout(id) values(true) on conflict do nothing;

create table if not exists public.reservation_day_messages (
  reservation_id uuid primary key references public.reservations(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  confirmation_sent_at timestamptz,
  claimed_at timestamptz,
  sent_at timestamptz,
  outcome text check (outcome in ('sent','failed_or_unknown'))
);

create table if not exists public.reservation_day_extensions (
  extension_id uuid primary key references public.reservations(id) on delete cascade,
  source_id uuid not null references public.reservations(id) on delete cascade,
  source_ends_at timestamptz not null,
  source_starts_at timestamptz not null,
  source_price_cents int not null,
  source_duration_minutes int not null,
  state text not null default 'pending' check (state in ('pending','applied','complete','expired','review')),
  notification_claimed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reservation_day_extensions_source on public.reservation_day_extensions(source_id);

alter table public.reservation_day_rollout enable row level security;
alter table public.reservation_day_messages enable row level security;
alter table public.reservation_day_extensions enable row level security;
revoke all on public.reservation_day_rollout, public.reservation_day_messages, public.reservation_day_extensions from public, anon, authenticated;
grant all on public.reservation_day_rollout, public.reservation_day_messages, public.reservation_day_extensions to service_role;

create or replace function public.create_reservation_day_extension(p_source_id uuid, p_expected_updated_at timestamptz, p_reservation jsonb)
returns public.reservations language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.reservations; e public.reservations;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_reservation->>'resource_code',0));
  select * into s from public.reservations where id=p_source_id for update;
  if s.id is null or p_expected_updated_at is null or s.updated_at<>p_expected_updated_at or s.payment_status<>'paid'
    or s.status not in ('confirmed','checked_in') or s.booking_type<>'karaoke'
    or s.resource_code<>p_reservation->>'resource_code' or s.ends_at>=(p_reservation->>'ends_at')::timestamptz
    or s.ends_at> (p_reservation->>'starts_at')::timestamptz
    or s.duration_minutes+(p_reservation->>'duration_minutes')::int>180 then
    raise exception 'reservation_changed';
  end if;
  if s.status='confirmed' and s.starts_at<=now()+interval '15 minutes' then
    raise exception 'Check in and start your room before adding more time this close to arrival';
  end if;
  update public.reservation_day_extensions d set state='expired' from public.reservations r
    where d.source_id=s.id and d.extension_id=r.id and d.state='pending'
      and r.payment_status='pending' and r.created_at<now()-interval '10 minutes';
  if exists(select 1 from public.reservation_day_extensions where source_id=s.id and state in ('pending','applied','review')) then
    raise exception 'An extension checkout is already open. Refresh to resume it or wait for it to expire.';
  end if;
  e:=public.create_reservation_if_available(p_reservation,s.id);
  insert into public.reservation_day_extensions(extension_id,source_id,source_ends_at,source_starts_at,source_price_cents,source_duration_minutes)
    values(e.id,s.id,s.ends_at,s.starts_at,s.price_cents,s.duration_minutes);
  return e;
end $$;

create or replace function public.apply_reservation_day_extension(p_extension_id uuid)
returns public.reservations language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.reservation_day_extensions; s public.reservations; e public.reservations;
begin
  select * into e from public.reservations where id=p_extension_id;
  perform pg_advisory_xact_lock(hashtextextended(e.resource_code,0));
  select * into d from public.reservation_day_extensions where extension_id=p_extension_id for update;
  select * into s from public.reservations where id=d.source_id for update;
  select * into e from public.reservations where id=p_extension_id for update;
  if d.extension_id is null or s.id is null or e.payment_status<>'paid' then raise exception 'Verified extension payment is required'; end if;
  if d.state in ('applied','complete') then return s; end if;
  if s.status not in ('confirmed','checked_in') or s.payment_status<>'paid' or s.resource_code<>e.resource_code
    or s.starts_at<>d.source_starts_at or s.ends_at<>d.source_ends_at or s.price_cents<>d.source_price_cents
    or s.duration_minutes<>d.source_duration_minutes or s.duration_minutes+e.duration_minutes>180
    or (s.status='confirmed' and s.starts_at<=now()+interval '5 minutes') then
    raise exception 'The original booking changed or check-in opened. Staff must verify this payment.';
  end if;
  if exists(select 1 from public.reservations r where r.resource_code=s.resource_code and r.id not in(s.id,e.id)
    and r.status in('confirmed','checked_in','pending_payment')
    and (r.status<>'pending_payment' or r.payment_status='paid' or r.created_at>now()-interval '10 minutes')
    and e.starts_at<r.ends_at+interval '20 minutes' and e.ends_at>r.starts_at-interval '20 minutes') then
    raise exception 'reservation_conflict';
  end if;
  update public.reservations set ends_at=e.ends_at,duration_minutes=s.duration_minutes+e.duration_minutes,
    price_cents=s.price_cents+e.price_cents where id=s.id returning * into s;
  update public.reservation_day_extensions set state='applied' where extension_id=e.id;
  return s;
end $$;

revoke all on function public.create_reservation_day_extension(uuid,timestamptz,jsonb) from public,anon,authenticated;
revoke all on function public.apply_reservation_day_extension(uuid) from public,anon,authenticated;
grant execute on function public.create_reservation_day_extension(uuid,timestamptz,jsonb) to service_role;
grant execute on function public.apply_reservation_day_extension(uuid) to service_role;
commit;
