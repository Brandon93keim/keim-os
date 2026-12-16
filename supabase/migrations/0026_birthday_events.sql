-- 0026: allow "birthday" as an event type.
-- Birthdays are all-day events with rrule FREQ=YEARLY whose start_time is the
-- real birth date, so age = occurrence year - birth year.
--
-- Down (only if no birthday rows remain):
--   alter table public.events drop constraint events_type_check;
--   alter table public.events add constraint events_type_check
--     check (type = any (array['meeting','job','personal','golf']));

alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type = any (array['meeting','job','personal','golf','birthday']));
