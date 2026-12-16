-- AppFolio omits zero lines from cash_flow_comparison and the sync skipped
-- zero values, so a line that dropped to zero (e.g. a receipt re-dated into
-- another month) never got a new row: af_cash_flow_latest / day_of_month /
-- month_end kept showing its last non-zero amount. The sync now writes an
-- explicit 0 for such lines; this backfills the ones already stuck.
--
-- For each line whose latest value is non-zero, if a later sync of the same
-- property + period no longer had it, insert a 0 at that first later sync.
-- The af_cash_flow insert trigger records it in af_cash_flow_changes.
WITH latest AS (
  SELECT * FROM public.af_cash_flow_latest
  WHERE amount <> 0
    AND row_type NOT IN ('total_income','total_expense','noi','net_other','cash_flow','unpaid_bills')
),
seen AS (
  SELECT l.*, (
    SELECT max(f.synced_at) FROM public.af_cash_flow f
    WHERE f.property_name = l.property_name AND f.account_name = l.account_name
      AND f.period_start = l.period_start
      AND f.account_number IS NOT DISTINCT FROM l.account_number
  ) AS last_seen
  FROM latest l
),
dropped AS (
  SELECT s.*, (
    SELECT min(t.synced_at) FROM public.af_cash_flow t
    WHERE t.row_type = 'total_income' AND t.property_name = s.property_name
      AND t.period_start = s.period_start
      AND t.synced_at > s.last_seen + interval '1 minute'
  ) AS dropped_at
  FROM seen s
)
INSERT INTO public.af_cash_flow
  (period_start, period_end, account_name, account_path, account_depth, row_type,
   property_name, amount, synced_at, account_type, account_number, parent_account)
SELECT period_start, period_end, account_name, account_path, account_depth, row_type,
       property_name, 0, dropped_at, account_type, account_number, parent_account
FROM dropped
WHERE dropped_at IS NOT NULL
ON CONFLICT DO NOTHING;
