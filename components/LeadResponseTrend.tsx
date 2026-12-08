'use client';

/**
 * Lead Lifecycle — daily responsiveness trend.
 *
 * One point per day: share of callers (repeat calls within an hour = one caller)
 * whose outcome was
 *   green   reached within 10 workday minutes (answered, or called back ≤ 10 min)
 *   orange  late callback, or only reached later (text / their next call)
 *   red     no contact of any kind since they called
 * Callers still inside their 10-minute window are left out until they resolve.
 * Workdays only (no weekends or Rippling company holidays): each caller is dated by
 * the workday their response clock starts (after-5 PM, weekend and holiday calls roll
 * to the next workday), matching the timers.
 * Follows the calendar's category / property / line filters.
 */

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { fetcher } from '../lib/swr';
import { CHART_COLORS } from '../lib/chartTheme';
import { isWorkday } from '../lib/businessMinutes';

type Category = 'resident' | 'prospect' | 'other';
type Status = 'green' | 'yellow' | 'late' | 'red' | 'pending';
interface Group { date: string; category: Category; property: string | null; line: string | null; status: Status }
interface Resp { range_start: string; range_end: string; groups: Group[] }

const RANGES = [14, 30, 60, 90];
const SERIES = [
  { key: 'green', label: 'Reached ≤ 10 min', color: CHART_COLORS.emerald },
  { key: 'orange', label: 'Late / reached later', color: CHART_COLORS.orange },
  { key: 'red', label: 'No contact', color: CHART_COLORS.rose },
] as const;

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export default function LeadResponseTrend({ category, property, line }: { category: 'all' | Category; property: string; line: string }) {
  const [days, setDays] = useState(30);
  const { data, error, isLoading } = useSWR<Resp>(`/api/admin/lead-lifecycle?trend=1&days=${days}`, fetcher, { refreshInterval: 120_000 });

  const rows = useMemo(() => {
    if (!data) return [];
    const byDay = new Map<string, { green: number; orange: number; red: number }>();
    for (let i = 0; addDays(data.range_start, i) <= data.range_end; i++) {
      const d = addDays(data.range_start, i);
      if (isWorkday(d)) byDay.set(d, { green: 0, orange: 0, red: 0 });
    }
    for (const g of data.groups) {
      if ((category !== 'all' && g.category !== category) || (property !== 'all' && g.property !== property) || (line !== 'all' && g.line !== line)) continue;
      const b = byDay.get(g.date); if (!b) continue;
      if (g.status === 'green' || g.status === 'yellow') b.green++;
      else if (g.status === 'late') b.orange++;
      else if (g.status === 'red') b.red++;
    }
    return [...byDay.entries()].map(([date, b]) => {
      const n = b.green + b.orange + b.red;
      const pct = (x: number) => (n ? Math.round((1000 * x) / n) / 10 : null);
      return { date, n, ...b, greenPct: pct(b.green), orangePct: pct(b.orange), redPct: pct(b.red) };
    });
  }, [data, category, property, line]);

  const totals = rows.reduce((a, r) => ({ n: a.n + r.n, green: a.green + r.green, orange: a.orange + r.orange, red: a.red + r.red }), { n: 0, green: 0, orange: 0, red: 0 });
  const pct = (x: number) => (totals.n ? `${Math.round((100 * x) / totals.n)}%` : '—');

  const TooltipBody = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null;
    const r = payload[0].payload;
    return (
      <div className="rounded-lg border border-white/10 bg-slate-900/95 px-3 py-2 text-xs shadow-lg">
        <div className="mb-1 font-semibold text-slate-100">{new Date(`${label}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })} · {r.n} caller{r.n === 1 ? '' : 's'}</div>
        {SERIES.map((s) => (
          <div key={s.key} className="flex items-center gap-2 text-slate-300">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.label}: <span className="ml-auto pl-3 font-medium text-slate-100">{r[`${s.key}Pct`] ?? '—'}%</span>
            <span className="text-slate-500">({r[s.key]})</span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="glass-card p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="text-sm font-semibold text-slate-100">Responsiveness by day</h2>
          <p className="text-[11px] text-slate-500">
            % of callers per workday (weekend, holiday &amp; after-5 PM calls count on the next workday, when their clock starts) · follows the filters above · {days}-day totals:{' '}
            <span style={{ color: CHART_COLORS.emerald }}>{pct(totals.green)} reached ≤ 10 min</span> ·{' '}
            <span style={{ color: CHART_COLORS.orange }}>{pct(totals.orange)} late</span> ·{' '}
            <span style={{ color: CHART_COLORS.rose }}>{pct(totals.red)} no contact</span>{' '}
            <span className="text-slate-600">({totals.n} callers)</span>
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-[var(--glass-border)] bg-surface-overlay p-0.5">
          {RANGES.map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`px-2.5 py-1 rounded text-xs font-medium ${days === d ? 'bg-accent/20 text-accent-light' : 'text-slate-400 hover:text-slate-200'}`}>{d}d</button>
          ))}
        </div>
      </div>
      {error && <div className="text-sm text-rose-300">Failed to load trend.</div>}
      <div className="h-64">
        {isLoading && !data ? <div className="flex h-full items-center justify-center text-xs text-slate-400">Loading trend…</div> : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 5, right: 12, bottom: 0, left: -12 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis dataKey="date" tickFormatter={fmtDay} tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
              <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip content={<TooltipBody />} wrapperStyle={{ zIndex: 50 }} />
              <Legend wrapperStyle={{ fontSize: 11, color: '#94a3b8' }} iconType="circle" iconSize={8} />
              {SERIES.map((s) => (
                <Line key={s.key} type="monotone" dataKey={`${s.key}Pct`} name={s.label} stroke={s.color} strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 4 }} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
