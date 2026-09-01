-- Keep the deployed resource catalog aligned with the booking application.
update public.resources
set max_duration_hours = 6
where booking_type = 'karaoke';

-- VIP packages remain a fixed two-hour seating.
update public.resources
set min_duration_hours = 2,
    max_duration_hours = 2
where booking_type = 'vip';
