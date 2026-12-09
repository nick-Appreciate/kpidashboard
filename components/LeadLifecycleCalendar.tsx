'use client';

/**
 * Lead Lifecycle — calendar of every inbound call over the trailing 5 days.
 *
 * Columns are days (oldest → today), rows are hours (Central). Each call is a card:
 *   green   answered
 *   yellow  missed, called back within 10 workday minutes
 *   orange  missed, called back after 10 workday minutes, or only reached later (text / their next call)
 *   red     missed, no contact of any kind with the number since
 *   gray    missed, still inside the 10-minute window
 * Workday minutes = Mon–Fri 9:15 AM–5:00 PM CT (shaded on the grid).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '../lib/swr';
import LeadResponseTrend from './LeadResponseTrend';
import { businessMinutesBetween, ctParts, isWorkday, WORKDAY_START_MIN, WORKDAY_END_MIN } from '../lib/businessMinutes';

type Category = 'resident' | 'prospect' | 'other';
type Status = 'green' | 'yellow' | 'late' | 'red' | 'pending';

interface Call {
  id: string; at: string; day: number; minute: number;
  phone: string; dial: string | null; name: string; unit: string | null;
  appfolio: { url: string; label: string } | null; // guest card (prospects) / occupancy (residents)
  category: Category; source: string; property: string | null; line: string | null;
  outcome: string; duration_seconds: number | null; agent: string | null;
  status: Status;
  callback: { at: string; agent: string | null; business_minutes: number; outcome: string; jc_id: string } | null;
  jc_id: string; has_transcript: boolean;
  waiting_minutes: number | null;
  group_id: string; group_size: number; group_status: Status;
  reached: { at: string; agent: string | null; via: 'their call' | 'text' | 'appfolio'; detail?: string | null } | null;
}
interface Resp { range_start: string; range_end: string; days: number; sla_minutes: number; workday: string; calls: Call[]; properties: string[]; lines: string[] }

const HOUR_PX = 96;        // an hour that has calls
const EMPTY_HOUR_PX = 22;  // an hour with no calls in range (kept, but compressed)
const CARD_PX = 50;
const NDAYS = 5;           // trailing days shown
const COLS = [0, 1, 2, 3, 4];

/** Card line for a missed call that was contacted some way other than a callback. */
const reachedText = (c: Call) => !c.reached ? ''
  : c.status === 'green' ? `✓ Reached on next call · ${firstName(c.reached.agent)}`
  : c.reached.via === 'text' ? `✉ Texted · ${firstName(c.reached.agent)} · ${fmtDayTime(c.reached.at)}`
  : c.reached.via === 'appfolio' ? `AF ${c.reached.detail || 'activity'} · ~${fmtDayTime(c.reached.at)}`
  : `✓ Reached later · ${firstName(c.reached.agent)} · ${fmtDayTime(c.reached.at)}`;

const STATUS: Record<Status, { label: string; card: string; dot: string }> = {
  green:   { label: 'Answered',               card: 'bg-emerald-500/15 border-emerald-500/50 text-emerald-50', dot: 'bg-emerald-400' },
  yellow:  { label: 'Called back ≤ 10 min',   card: 'bg-yellow-300/10 border-yellow-300/80 text-yellow-50',    dot: 'bg-yellow-300' },
  late:    { label: 'Late / reached later',   card: 'bg-orange-600/30 border-orange-500 border-2 border-dashed text-orange-50', dot: 'bg-orange-500' },
  red:     { label: 'No contact since',       card: 'bg-rose-600/25 border-rose-500 border-2 text-rose-50',     dot: 'bg-rose-500' },
  pending: { label: 'Waiting (< 10 min)',     card: 'bg-slate-500/15 border-slate-400/50 text-slate-100',     dot: 'bg-slate-400' },
};
const CATEGORY: Record<Category, { label: string; chip: string }> = {
  resident: { label: 'Resident', chip: 'bg-sky-500/20 text-sky-200' },
  prospect: { label: 'Prospect', chip: 'bg-violet-500/20 text-violet-200' },
  other:    { label: 'Other',    chip: 'bg-slate-500/25 text-slate-300' },
};
const SOURCE_LABEL: Record<string, string> = {
  tenant: 'Current resident', prospect: 'Prospect', new_leasing_caller: 'New caller on Leasing line (no guest card yet)', former_tenant: 'Former resident', vendor: 'Vendor', unknown: 'Unknown number',
};

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });
const fmtDayTime = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const fmtHour = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
const firstName = (n: string | null) => (n || '').split(' ')[0] || '—';
const mins = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)}h ${n % 60}m`);

/** Open the JustCall web dialer with the number pre-filled (JustCall's documented popup URL). */
function openDialer(e: { stopPropagation: () => void; preventDefault?: () => void }, number: string | null) {
  e.stopPropagation(); e.preventDefault?.();
  if (!number) return;
  window.open(`https://app.justcall.io/dialer?numbers=${encodeURIComponent(number)}`, 'justcall_dialer', 'width=385,height=665');
}

function CallButton({ number, className = '', label }: { number: string | null; className?: string; label?: string }) {
  if (!number) return null;
  return (
    <span role="button" tabIndex={0} title={`Call ${number} in JustCall`}
      onClick={(e) => openDialer(e, number)}
      onAuxClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDialer(e, number); }}
      className={`inline-flex items-center justify-center gap-1 rounded bg-white/15 hover:bg-white/30 cursor-pointer ${className}`}>
      📞{label && <span>{label}</span>}
    </span>
  );
}

/** Small "open in AppFolio" link that doesn't trigger the card's own click. */
function AppFolioLink({ link, className = '', label }: { link: Call['appfolio']; className?: string; label?: string }) {
  if (!link) return null;
  return (
    <a href={link.url} target="_blank" rel="noopener noreferrer" title={`Open ${link.label.toLowerCase()} in AppFolio`}
      onClick={(e) => e.stopPropagation()} onAuxClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
      className={`inline-flex items-center justify-center gap-1 rounded bg-white/15 hover:bg-white/30 ${className}`}>
      AF↗{label && <span>{label}</span>}
    </a>
  );
}

/** Side-by-side lanes for cards that overlap vertically within one day. */
function layoutDay(calls: Call[], y: (minute: number) => number) {
  const sorted = [...calls].sort((a, b) => a.minute - b.minute);
  const placed: { call: Call; top: number; lane: number; lanes: number }[] = [];
  let cluster: typeof placed = [];
  let clusterEnd = -1;
  const laneEnds: number[] = [];
  const flush = () => { const n = Math.max(1, ...cluster.map((p) => p.lane + 1)); cluster.forEach((p) => (p.lanes = n)); cluster = []; laneEnds.length = 0; };
  for (const call of sorted) {
    const top = y(call.minute);
    if (top >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= top);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
    laneEnds[lane] = top + CARD_PX;
    const p = { call, top, lane, lanes: 1 };
    cluster.push(p); placed.push(p);
    clusterEnd = Math.max(clusterEnd, top + CARD_PX);
  }
  flush();
  return placed;
}

const PAGE_PATH = '/leasing/lifecycle';
const callDate = (at: string) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
// Each card has its own URL: ?call=<JustCall id>&date=<call day, CT> reopens it (date picks the 5-day window).
const callHref = (c: { jc_id: string; at: string }) => `${PAGE_PATH}?call=${encodeURIComponent(c.jc_id)}&date=${callDate(c.at)}`;

export default function LeadLifecycleCalendar() {
  const [end, setEnd] = useState<string | null>(null); // last day shown; null = today
  const [category, setCategory] = useState<'all' | Category>('all');
  const [property, setProperty] = useState('all');
  const [line, setLine] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | Status>('all');
  const [selected, setSelected] = useState<Call | null>(null);
  const [showOtherOpen, setShowOtherOpen] = useState(false); // "Other" callers hidden from Open items by default
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingCall = useRef<string | null>(null); // call id from the URL, opened once its window loads
  const [copied, setCopied] = useState(false);

  // Deep link: ?call=<id>&date=YYYY-MM-DD → show a window with that day in it (two days of context after it), then open the card.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get('call'), date = q.get('date');
    if (!id) return;
    pendingCall.current = id;
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const todayCt = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
      const target = addDays(date, 2);
      setEnd(target >= todayCt ? null : target);
    }
  }, []);
  // Keep the address bar on the open card's link (cleared when the drawer closes).
  useEffect(() => {
    if (pendingCall.current) return; // don't wipe an incoming link before it has opened
    const url = selected ? callHref(selected) : PAGE_PATH;
    if (window.location.pathname + window.location.search !== url) window.history.replaceState(window.history.state, '', url);
    setCopied(false);
  }, [selected]);
  // Open card: plain click opens the drawer; Cmd/Ctrl-click or middle-click opens the card's link in a new tab.
  const openCall = (c: Call, e?: React.MouseEvent) => {
    if (e && (e.metaKey || e.ctrlKey || e.button === 1)) { window.open(callHref(c), '_blank'); return; }
    setSelected(c);
  };
  const copyLink = async (c: Call) => {
    try { await navigator.clipboard.writeText(window.location.origin + callHref(c)); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };

  const { data, error, isLoading } = useSWR<Resp>(`/api/admin/lead-lifecycle${end ? `?end=${end}` : ''}`, fetcher, { refreshInterval: 20_000, revalidateOnFocus: true });
  const rangeStart = data?.range_start ?? (end ? addDays(end, -(NDAYS - 1)) : null);
  const rangeEnd = data?.range_end ?? end;
  useEffect(() => {
    const id = pendingCall.current;
    if (!id || !data) return;
    const hit = data.calls.find((c) => c.jc_id === id || c.id === id);
    pendingCall.current = null;
    if (hit) setSelected(hit);
  }, [data]);


  const scoped = useMemo(() => (data?.calls || []).filter((c) =>
    (property === 'all' || c.property === property) && (line === 'all' || c.line === line) && (category === 'all' || c.category === category)), [data, property, line, category]);
  // Status filter matches the metric (the caller's group outcome) so the counts and cards agree.
  const visible = useMemo(() => scoped.filter((c) => statusFilter === 'all' || c.group_status === statusFilter), [scoped, statusFilter]);

  const catCounts = useMemo(() => {
    const base = (data?.calls || []).filter((c) => (property === 'all' || c.property === property) && (line === 'all' || c.line === line));
    const groups = (list: Call[]) => new Set(list.map((c) => c.group_id)).size;
    return { all: groups(base), resident: groups(base.filter((c) => c.category === 'resident')), prospect: groups(base.filter((c) => c.category === 'prospect')), other: groups(base.filter((c) => c.category === 'other')) };
  }, [data, property, line]);
  const statusCounts = useMemo(() => {
    const out: Record<Status, number> = { green: 0, yellow: 0, late: 0, red: 0, pending: 0 };
    const seen = new Set<string>();
    scoped.forEach((c) => { if (!seen.has(c.group_id)) { seen.add(c.group_id); out[c.group_status]++; } });
    return out;
  }, [scoped]);
  const responded = statusCounts.green + statusCounts.yellow;
  const scoredTotal = responded + statusCounts.late + statusCounts.red;

  // Every hour stays on the grid; hours with no visible calls in range are compressed
  // so after-hours and weekend calls are on screen without scrolling.
  const hourPx = useMemo(() => {
    const busy = new Set(visible.map((c) => Math.floor(c.minute / 60)));
    return Array.from({ length: 24 }, (_, h) => (busy.has(h) || (h >= 9 && h < 17) ? HOUR_PX : EMPTY_HOUR_PX));
  }, [visible]);
  const hourTop = useMemo(() => { const t = [0]; hourPx.forEach((px) => t.push(t[t.length - 1] + px)); return t; }, [hourPx]);
  const y = (minute: number) => { const h = Math.min(23, Math.floor(minute / 60)); return hourTop[h] + ((minute - h * 60) / 60) * hourPx[h]; };
  const byDay = useMemo(() => COLS.map((_, i) => layoutDay(visible.filter((c) => c.day === i), y)), [visible, hourTop]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open items: callers (repeat calls within an hour = one caller) still waiting on
  // contact — no callback, text or answered call with the number since they called.
  // Respects the category / property / line filters (not the outcome filter).
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 1000); return () => clearInterval(t); }, []);
  const openItems = useMemo(() => {
    const groups = new Map<string, Call[]>();
    for (const c of scoped) { if (!groups.has(c.group_id)) groups.set(c.group_id, []); groups.get(c.group_id)!.push(c); }
    const all = data?.calls || [];
    const out: { first: Call; last: Call; calls: Call[] }[] = [];
    for (const list of groups.values()) {
      const first = list.reduce((a, b) => (a.at < b.at ? a : b));
      if (first.group_status !== 'red' && first.group_status !== 'pending') continue;
      if (first.category === 'other' && !showOtherOpen && category !== 'other') continue;
      const last = list.reduce((a, b) => (a.at > b.at ? a : b));
      const reachedLater = all.some((c) => c.phone === first.phone && c.at > last.at && c.status === 'green');
      if (!reachedLater) out.push({ first, last, calls: list });
    }
    // Prospects first (they're the leads we lose), then residents, then other; longest waiting first within each.
    const rank: Record<Category, number> = { prospect: 0, resident: 1, other: 2 };
    return out.sort((a, b) => rank[a.first.category] - rank[b.first.category] || a.first.at.localeCompare(b.first.at));
  }, [scoped, data, showOtherOpen, category]);
  const inWorkday = (() => { const p = ctParts(new Date(tick)); const m = p.hh * 60 + p.mm; return isWorkday(`${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`) && m >= WORKDAY_START_MIN && m < WORKDAY_END_MIN; })();
  const clock = (fromIso: string) => {
    const secs = Math.floor(businessMinutesBetween(new Date(fromIso), new Date(tick)) * 60);
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
    return { secs, text: h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(sec).padStart(2, '0')}` };
  };

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const nowMin = (() => { const p = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Chicago', hour12: false }).split(':'); return +p[0] * 60 + +p[1]; })();

  return (
    <div className="p-4 md:p-6 space-y-4">
      {/* Header + filters */}
      <div className="sticky-header -mx-4 md:-mx-6 px-4 md:px-6 py-3 flex flex-wrap items-center gap-3 border-b border-[var(--glass-border)]">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold text-slate-100">Lead Lifecycle</h1>
          <p className="text-[11px] text-slate-500">Every inbound call · response clock counts only {data?.workday ?? '9:15 AM–5:00 PM CT, Mon–Fri'} · repeat calls from one number within an hour count once</p>
        </div>
        <div className="inline-flex items-center gap-1">
          <button onClick={() => rangeEnd && setEnd(addDays(rangeEnd, -NDAYS))} className="px-2 py-1 rounded text-xs text-slate-300 hover:bg-white/10" aria-label="Previous 5 days">‹</button>
          <button onClick={() => setEnd(null)} className="px-2.5 py-1 rounded text-xs text-slate-300 hover:bg-white/10">Last 5 days</button>
          <button onClick={() => rangeEnd && (addDays(rangeEnd, NDAYS) >= today ? setEnd(null) : setEnd(addDays(rangeEnd, NDAYS)))} disabled={!end} className="px-2 py-1 rounded text-xs text-slate-300 hover:bg-white/10 disabled:opacity-30" aria-label="Next 5 days">›</button>
          {rangeStart && rangeEnd && <span className="ml-1 text-xs text-slate-400">{new Date(`${rangeStart}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – {new Date(`${rangeEnd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>}
        </div>
        <select value={line} onChange={(e) => setLine(e.target.value)} className="dark-select px-2.5 py-1.5 text-xs" aria-label="Phone line">
          <option value="all">All lines</option>
          {(data?.lines || []).map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select value={property} onChange={(e) => setProperty(e.target.value)} className="dark-select px-2.5 py-1.5 text-xs" aria-label="Property">
          <option value="all">All properties</option>
          {(data?.properties || []).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-[var(--glass-border)] bg-surface-overlay p-0.5">
          {(['all', 'resident', 'prospect', 'other'] as const).map((k) => (
            <button key={k} onClick={() => setCategory(k)}
              className={`px-2.5 py-1 rounded text-xs font-medium ${category === k ? 'bg-accent/20 text-accent-light' : 'text-slate-400 hover:text-slate-200'}`}>
              {k === 'all' ? 'All' : CATEGORY[k].label} <span className="opacity-60">{catCounts[k]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <button onClick={() => setStatusFilter('all')} className={`px-2 py-0.5 rounded ${statusFilter === 'all' ? 'bg-white/10 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>All outcomes</button>
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <button key={s} onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded ${statusFilter === s ? 'bg-white/10 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>
              <span className={`w-2 h-2 rounded-full ${STATUS[s].dot}`} />{STATUS[s].label} <span className="opacity-60">{statusCounts[s]}</span>
            </button>
          ))}
        </div>
        {scoredTotal > 0 && (
          <span className="ml-auto text-[11px] text-slate-400">
            Reached within 10 min: <span className="text-slate-100 font-medium">{Math.round((100 * responded) / scoredTotal)}%</span> ({responded}/{scoredTotal})
            <span className="mx-1.5 text-slate-600">·</span>Late / reached later: <span className="text-orange-300 font-medium">{statusCounts.late}</span>
            <span className="mx-1.5 text-slate-600">·</span>No contact since: <span className="text-rose-300 font-medium">{statusCounts.red}</span>
          </span>
        )}
      </div>

      {error && <div className="text-rose-300 text-sm">Failed to load calls.</div>}

      <div className="flex flex-col xl:flex-row gap-4 items-stretch xl:items-start">
      {/* Calendar */}
      <div ref={scrollRef} className="glass-card overflow-auto max-h-[75vh] relative flex-1 min-w-0">
        <div className="min-w-[640px]">
          <div className="sticky top-0 z-10 grid grid-cols-[40px_repeat(5,minmax(0,1fr))] bg-[var(--surface-base,#0b1120)] border-b border-[var(--glass-border)]">
            <div />
            {COLS.map((i) => {
              const iso = rangeStart ? addDays(rangeStart, i) : '';
              const n = (byDay[i] || []).length;
              return (
                <div key={i} className={`px-1.5 py-2 text-[11px] border-l border-[var(--glass-border)] ${iso === today ? 'text-accent-light' : 'text-slate-300'}`}>
                  <span className="font-medium">{iso && new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</span>{' '}
                  <span className="text-slate-500">{iso && new Date(`${iso}T12:00:00Z`).getUTCDate()}</span>
                  <span className="float-right text-slate-500">{n}</span>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-[40px_repeat(5,minmax(0,1fr))] relative" style={{ height: hourTop[24] }}>
            {/* Hour labels */}
            <div className="relative">
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className={`absolute right-1 text-[9px] -translate-y-1/2 ${hourPx[h] === HOUR_PX ? 'text-slate-500' : 'text-slate-600'}`} style={{ top: hourTop[h] }}>{h ? fmtHour(h) : ''}</div>
              ))}
            </div>
            {COLS.map((i) => {
              const iso = rangeStart ? addDays(rangeStart, i) : '';
              const weekday = iso ? isWorkday(iso) : true; // shade only real workdays (no weekends / company holidays)
              return (
                <div key={i} className="relative border-l border-[var(--glass-border)]">
                  {/* hour lines */}
                  {Array.from({ length: 24 }, (_, h) => <div key={h} className="absolute inset-x-0 border-t border-white/5" style={{ top: hourTop[h] }} />)}
                  {/* workday shading 9:15–5:00 */}
                  {weekday && <div className="absolute inset-x-0 bg-white/[0.035]" style={{ top: y(555), height: y(1020) - y(555) }} />}
                  {/* now line */}
                  {iso === today && <div className="absolute inset-x-0 border-t-2 border-rose-400/70 z-[5]" style={{ top: y(nowMin) }} />}
                  {(byDay[i] || []).map(({ call, top, lane, lanes }) => {
                    const st = STATUS[call.status];
                    return (
                      <div key={call.id} role="button" tabIndex={0} onClick={(e) => openCall(call, e)} onAuxClick={(e) => { if (e.button === 1) openCall(call, e); }} onKeyDown={(e) => { if (e.key === 'Enter') setSelected(call); }}
                        title={`${call.name} · ${fmtTime(call.at)}`}
                        className={`absolute cursor-pointer rounded-md border px-2 py-1 text-left overflow-hidden hover:z-[6] hover:ring-1 hover:ring-white/40 ${st.card}`}
                        style={{ top, height: CARD_PX - 2, left: `calc(${(100 * lane) / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}>
                        <div className="flex items-center gap-1 text-[11px] leading-tight">
                          <span className="shrink-0 whitespace-nowrap font-semibold">{fmtTime(call.at)}</span>
                          <span className={`px-1 rounded text-[9px] ${CATEGORY[call.category].chip}`}>{CATEGORY[call.category].label[0]}</span>
                          <span className="truncate">{call.name}{call.unit ? ` · ${call.unit}` : ''}</span>
                          {call.has_transcript && <span className="shrink-0 text-[9px] opacity-70" title="Transcript available">📝</span>}
                          {call.group_size > 1 && <span className="ml-auto shrink-0 px-1 rounded bg-white/15 text-[9px]" title={`${call.group_size} calls within an hour — counted once`}>×{call.group_size}</span>}
                          <AppFolioLink link={call.appfolio} className={`${call.group_size > 1 ? '' : 'ml-auto'} shrink-0 px-1 text-[9px]`} />
                          <CallButton number={call.dial} className={`${call.group_size > 1 || call.appfolio ? '' : 'ml-auto'} shrink-0 px-1 text-[10px]`} />
                        </div>
                        <div className="text-[11px] leading-tight opacity-80 truncate">
                          {call.reached ? reachedText(call)
                            : call.status === 'green' ? `✓ ${firstName(call.agent)}`
                            : call.callback ? `↩ ${firstName(call.callback.agent)} · ${mins(call.callback.business_minutes)}`
                            : call.status === 'pending' ? `Missed · ${call.waiting_minutes} min so far` : '✕ No contact since'}
                        </div>
                        <div className="text-[10px] leading-tight opacity-60 truncate">{call.line || 'JustCall'}{call.property ? ` · ${call.property}` : ''}</div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
        {isLoading && <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">Loading calls…</div>}
      </div>

      {/* Open items — live */}
      <aside className="glass-card order-first xl:order-none xl:w-80 shrink-0 max-h-[40vh] xl:max-h-[75vh] overflow-auto">
        <div className="sticky top-0 z-10 px-3 py-2 border-b border-[var(--glass-border)] bg-[var(--surface-base,#0b1120)] flex items-center gap-2">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-60 animate-ping" /><span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" /></span>
          <span className="text-xs font-semibold text-slate-100">Open items</span>
          <span className="text-[11px] text-slate-400">{openItems.length}</span>
          <span className={`ml-auto text-[10px] ${inWorkday ? 'text-emerald-300' : 'text-slate-500'}`}>{inWorkday ? 'clock running' : 'clock paused · off hours'}</span>
        </div>
        {category !== 'other' && (
          <label className="flex items-center gap-1.5 px-3 py-1.5 border-b border-white/5 text-[10px] text-slate-400 cursor-pointer select-none">
            <input type="checkbox" checked={showOtherOpen} onChange={(e) => setShowOtherOpen(e.target.checked)} className="accent-current h-3 w-3" />
            Show “Other” callers (vendors, unknown non-leasing numbers)
          </label>
        )}
        {!openItems.length && <div className="p-4 text-xs text-slate-500">Nothing open — every caller in these 5 days has been answered or called back.</div>}
        <ul className="divide-y divide-white/5">
          {openItems.map(({ first, last, calls }) => {
            const t = clock(first.at);
            const over = t.secs >= (data?.sla_minutes ?? 10) * 60;
            return (
              <li key={first.group_id}>
                <div role="button" tabIndex={0} onClick={(e) => openCall(last, e)} onAuxClick={(e) => { if (e.button === 1) openCall(last, e); }} onKeyDown={(e) => { if (e.key === 'Enter') setSelected(last); }} className="w-full cursor-pointer text-left px-3 py-2 hover:bg-white/5">
                  <div className="flex items-center gap-1.5">
                    <span className={`px-1 rounded text-[9px] ${CATEGORY[first.category].chip}`}>{CATEGORY[first.category].label}</span>
                    <span className="text-xs text-slate-100 truncate">{first.name}{first.unit ? ` · ${first.unit}` : ''}</span>
                    <span className={`ml-auto shrink-0 font-mono text-xs tabular-nums ${over ? 'text-rose-300' : 'text-amber-200'}`}>{t.text}</span>
                    <AppFolioLink link={first.appfolio} className="shrink-0 px-1.5 py-0.5 text-[10px]" />
                    <CallButton number={first.dial} className="shrink-0 px-1.5 py-0.5 text-[11px]" />
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400 truncate">
                    {fmtDayTime(first.at)}{calls.length > 1 ? ` · ${calls.length} calls` : ''} · {first.outcome}{first.agent ? ` · rang ${firstName(first.agent)}` : ''}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">{first.line || 'JustCall'}{first.property ? ` · ${first.property}` : ''} · {first.phone}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>
      </div>

      <LeadResponseTrend category={category} property={property} line={line} />

      {/* Detail drawer */}
      {selected && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={() => setSelected(null)}>
          <div className="w-full max-w-sm h-full glass-card rounded-none p-5 overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold text-slate-100">{selected.name}</div>
                <div className="text-xs text-slate-400">{selected.phone}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <CallButton number={selected.dial} label="Call back in JustCall" className="px-2.5 py-1 text-xs text-slate-100 bg-emerald-500/25 hover:bg-emerald-500/40" />
                  <AppFolioLink link={selected.appfolio} label={selected.appfolio ? `Open ${selected.appfolio.label.toLowerCase()}` : ''} className="px-2.5 py-1 text-xs text-slate-100 bg-sky-500/25 hover:bg-sky-500/40" />
                  <button onClick={() => copyLink(selected)} className="px-2.5 py-1 rounded text-xs text-slate-100 bg-white/10 hover:bg-white/20" title={callHref(selected)}>{copied ? '✓ Link copied' : '🔗 Copy link'}</button>
                </div>
              </div>
              <button onClick={() => setSelected(null)} className="text-slate-400 hover:text-slate-100 text-lg leading-none" aria-label="Close">×</button>
            </div>
            <div className={`mt-3 inline-flex items-center gap-1.5 px-2 py-1 rounded border text-xs ${STATUS[selected.status].card}`}>
              <span className={`w-2 h-2 rounded-full ${STATUS[selected.status].dot}`} />{STATUS[selected.status].label}
            </div>
            <dl className="mt-4 grid grid-cols-[110px_1fr] gap-y-2 text-xs">
              <dt className="text-slate-500">Caller</dt><dd className="text-slate-200">{SOURCE_LABEL[selected.source] || selected.source}</dd>
              <dt className="text-slate-500">Property</dt><dd className="text-slate-200">{selected.property || '—'}{selected.unit ? ` · ${selected.unit}` : ''}</dd>
              <dt className="text-slate-500">Called</dt><dd className="text-slate-200">{fmtDayTime(selected.at)} on {selected.line || 'JustCall'}</dd>
              <dt className="text-slate-500">Outcome</dt><dd className="text-slate-200 capitalize">{selected.outcome}{selected.duration_seconds && selected.outcome === 'answered' ? ` · ${Math.round(selected.duration_seconds / 60)} min` : ''}</dd>
              <dt className="text-slate-500">{selected.outcome === 'answered' ? 'Answered by' : 'Rang'}</dt><dd className="text-slate-200">{selected.agent || '—'}</dd>
              {selected.reached && (<>
                <dt className="text-slate-500">Reached</dt>
                <dd className="text-slate-200">{selected.reached.via === 'text'
                  ? `Not called back — texted by ${selected.reached.agent || 'someone'} at ${fmtDayTime(selected.reached.at)}`
                  : selected.reached.via === 'appfolio'
                  ? `Not called back — AppFolio guest card shows “${selected.reached.detail}” (seen by ~${fmtDayTime(selected.reached.at)})`
                  : `${selected.status === 'green' ? 'Called again' : 'Not called back — they called again'} at ${fmtDayTime(selected.reached.at)}, answered by ${selected.reached.agent || 'someone'}`}</dd>
              </>)}
              {selected.outcome !== 'answered' && !selected.reached && (<>
                <dt className="text-slate-500">Callback</dt>
                <dd className="text-slate-200">{selected.callback
                  ? `${selected.callback.agent || 'Someone'} at ${fmtDayTime(selected.callback.at)} (${selected.callback.outcome}) — ${mins(selected.callback.business_minutes)} of workday time`
                  : `None yet — ${mins(selected.waiting_minutes ?? 0)} of workday time so far`}</dd>
              </>)}
              {selected.group_size > 1 && (<>
                <dt className="text-slate-500">Repeat calls</dt>
                <dd className="text-slate-200">{selected.group_size} calls from this number within an hour — counted once in the metrics as <span className="inline-flex items-center gap-1"><span className={`w-2 h-2 rounded-full ${STATUS[selected.group_status].dot}`} />{STATUS[selected.group_status].label.toLowerCase()}</span></dd>
              </>)}
            </dl>
            {selected.outcome === 'answered' || selected.outcome === 'voicemail'
              ? <Transcript id={selected.jc_id} title={selected.outcome === 'voicemail' ? 'Voicemail' : 'Call transcript'} />
              : null}
            {selected.callback && selected.callback.outcome === 'answered' && <Transcript id={selected.callback.jc_id} title="Callback transcript" />}
          </div>
        </div>
      )}
    </div>
  );
}

interface TranscriptResp { status: string; summary: string | null; sentiment: string | null; lines: { speaker: string; text: string; start: number | null }[] }

function Transcript({ id, title }: { id: string; title: string }) {
  const { data, isLoading } = useSWR<TranscriptResp>(`/api/admin/lead-lifecycle/transcript?id=${id}`, fetcher);
  const ts = (n: number | null) => (n == null ? '' : `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`);
  return (
    <div className="mt-5">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
        {title}
        {data?.sentiment && <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-slate-300">{data.sentiment}</span>}
      </div>
      {isLoading && <div className="mt-2 text-[11px] text-slate-500">Loading…</div>}
      {data && !data.lines.length && (
        <div className="mt-2 text-[11px] text-slate-500">
          {data.status === 'missing' || data.status === 'empty' ? 'Transcript not available yet — JustCall usually has it within ~30 minutes of the call.' : 'No transcript for this call.'}
        </div>
      )}
      {data?.summary && <p className="mt-2 text-[11px] text-slate-300 bg-white/5 rounded p-2">{data.summary}</p>}
      {!!data?.lines.length && (
        <div className="mt-2 space-y-1.5 max-h-[45vh] overflow-auto pr-1">
          {data.lines.map((l, i) => (
            <div key={i} className="text-[11px] leading-snug">
              <span className="text-slate-500 mr-1 tabular-nums">{ts(l.start)}</span>
              <span className="font-medium text-slate-300">{l.speaker}:</span>{' '}
              <span className="text-slate-200">{l.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

