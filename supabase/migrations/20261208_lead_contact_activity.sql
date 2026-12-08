-- Lead Lifecycle: contact that happens outside JustCall calls/texts.
--
-- af_guest_card_activity — outbound activity on AppFolio guest cards
--    (Text Sent / Email Sent / Call). AppFolio's guest_cards report only exposes
--    the *latest* activity, date-only, so a trigger on leasing_reports logs each
--    change as it's observed (sync-appfolio every 15 min, lead-engine poll every
--    5 min for today's cards). observed_at is therefore "no later than", ±15 min.

create table if not exists public.af_guest_card_activity (
  id bigserial primary key,
  leasing_report_id uuid not null references public.leasing_reports(id) on delete cascade,
  phone_norm text,
  activity_type text not null,
  activity_date date,
  observed_at timestamptz not null default now()
);
create index if not exists af_guest_card_activity_phone_idx on public.af_guest_card_activity (phone_norm, observed_at);
alter table public.af_guest_card_activity enable row level security;
drop policy if exists "authenticated read" on public.af_guest_card_activity;
create policy "authenticated read" on public.af_guest_card_activity for select to authenticated using (true);

create or replace function public.log_guest_card_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.last_activity_type in ('Text Sent', 'Email Sent', 'Call')
     and (tg_op = 'INSERT'
          or new.last_activity_type is distinct from old.last_activity_type
          or new.last_activity_date is distinct from old.last_activity_date) then
    insert into public.af_guest_card_activity (leasing_report_id, phone_norm, activity_type, activity_date)
    values (new.id, nullif(right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 10), ''),
            new.last_activity_type, new.last_activity_date::date);
  end if;
  return new;
end $$;

drop trigger if exists leasing_reports_log_activity on public.leasing_reports;
create trigger leasing_reports_log_activity
  after insert or update of last_activity_type, last_activity_date on public.leasing_reports
  for each row execute function public.log_guest_card_activity();
