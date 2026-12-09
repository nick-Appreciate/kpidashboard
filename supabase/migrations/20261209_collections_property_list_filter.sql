-- Collections charts: filter by a list of properties (regions / Farquhar), not just one.
-- property_filters (text[]) is ANDed with the existing single property_filter; NULL = no filter.

drop function if exists public.get_rent_roll_daily_summary_030(date, text, text);
create function public.get_rent_roll_daily_summary_030(start_date date, property_filter text default null, status_filter text default null, property_filters text[] default null)
 returns table(snapshot_date date, total_outstanding numeric, monthly_outstanding numeric, total_rent numeric, account_count bigint)
 language sql stable
as $function$
  with daily as (
    select r.snapshot_date, r.property, r.unit, r.past_due, r.total_rent, r.status
    from rent_roll_snapshots r
    where r.snapshot_date >= start_date
      and r.status not ilike 'Vacant%'
      and (property_filter is null or r.property = property_filter)
      and (property_filters is null or r.property = any(property_filters))
      and (status_filter is null
        or (status_filter = 'current' and r.status = 'Current')
        or (status_filter = 'evict' and r.status = 'Evict'))
  ),
  month_starts as (
    select distinct on (date_trunc('month', d.snapshot_date), d.property, d.unit)
      date_trunc('month', d.snapshot_date)::date as month_start, d.property, d.unit,
      greatest(d.past_due, 0) as baseline_past_due
    from daily d
    order by date_trunc('month', d.snapshot_date), d.property, d.unit, d.snapshot_date
  )
  select d.snapshot_date,
    coalesce(sum(greatest(d.past_due, 0)), 0) as total_outstanding,
    coalesce(sum(greatest(d.past_due - coalesce(ms.baseline_past_due, 0), 0)), 0) as monthly_outstanding,
    coalesce(sum(d.total_rent), 0) as total_rent,
    count(*) filter (where d.past_due > 0) as account_count
  from daily d
  left join month_starts ms
    on date_trunc('month', d.snapshot_date)::date = ms.month_start and d.property = ms.property and d.unit = ms.unit
  group by d.snapshot_date
  order by d.snapshot_date;
$function$;

drop function if exists public.get_rent_roll_status_counts(date, text);
create function public.get_rent_roll_status_counts(start_date date, property_filter text default null, property_filters text[] default null)
 returns table(snapshot_date date, status text, unit_count bigint, total_past_due numeric)
 language sql stable
as $function$
  select r.snapshot_date, r.status, count(*) as unit_count,
    coalesce(sum(case when r.past_due > 0 then r.past_due else 0 end), 0) as total_past_due
  from rent_roll_snapshots r
  where r.snapshot_date >= start_date
    and (property_filter is null or r.property = property_filter)
    and (property_filters is null or r.property = any(property_filters))
  group by r.snapshot_date, r.status
  order by r.snapshot_date, r.status;
$function$;
