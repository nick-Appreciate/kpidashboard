/**
 * /api/admin/lead-lifecycle
 *
 * GET ?end=YYYY-MM-DD  (last day shown, Central; default today)
 *     &days=N            (default 5, max 90)
 *     &trend=1           (one slim row per caller group — for the trend chart)
 *
 * Every inbound JustCall call in the trailing 5 days (end-4 … end), classified and scored:
 *   category  resident (current/notice/future tenant) | prospect (incl. unknown
 *             numbers calling the Leasing line) | other
 *             — matched by phone against justcall_contact_sync, the
 *             AppFolio-derived contact list that names numbers in JustCall.
 *   status    green   answered
 *             yellow  missed, but we called back within 10 workday minutes
 *             late    missed, called back after 10 workday minutes — or never
 *                     called back but contacted later some other way: a person
 *                     texted them in JustCall, AppFolio guest-card activity
 *                     (Text/Email Sent, Call), or they called again and got through.
 *                     Lead-engine automated texts don't count.
 *             red     missed and no contact of any kind with the number since
 *             pending missed, no callback yet, and fewer than 10 workday
 *                     minutes have elapsed (still has time)
 *   Workday minutes = Mon–Fri 9:15 AM–5:00 PM Central, minus Rippling company holidays (lib/businessMinutes).
 *   group_*   repeat calls from one number within an hour of its first call;
 *             metrics count each group once (group_status), cards show each call.
 *   A callback = any outgoing call attempt to the same number after the
 *   missed call (answered or not — the attempt is the response).
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePage } from '../../../../lib/auth';
import { fetchAllRows } from '../../../../lib/supabase-paging';
import { businessMinutesBetween, ctParts, ctToUtc, isWorkday, WORKDAY_END_MIN } from '../../../../lib/businessMinutes';

export const dynamic = 'force-dynamic';

const SLA_MIN = 10;
const APPFOLIO_BASE = 'https://appreciateinc.appfolio.com';
const DEFAULT_DAYS = 5; // trailing window shown on the calendar
const MISSED = new Set(['missed', 'voicemail', 'abandoned']);

type Category = 'resident' | 'prospect' | 'other';
type Status = 'green' | 'yellow' | 'late' | 'red' | 'pending';

interface CallRow {
  id: string; call_sid: string; contact_number_norm: string | null; contact_number: string | null; contact_name: string | null;
  direction: string; call_type: string; call_at: string; duration_seconds: number | null;
  agent_name: string | null; justcall_line_name: string | null;
}

function displayPhone(n: string | null) {
  return n && n.length === 10 ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}` : n || 'Unknown';
}

/** "Jala T. Adams - 1906-11" → { name: "Jala T. Adams", unit: "1906-11" } */
function splitLabel(label: string, source: string) {
  const name = label.replace(/\s+-\s+(Prospect|Vendor)$/i, '').replace(/\s+-\s+.+?(\s+\(former\))?$/, '');
  const unit = source === 'tenant' || source === 'former_tenant' ? (label.match(/\s+-\s+(.+?)(\s+\(former\))?$/)?.[1] ?? null) : null;
  return { name: name || label, unit };
}

function addDaysIso(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}

function clockStartDay(iso: string, minute: number) {
  let day = iso;
  if (!isWorkday(day) || minute >= WORKDAY_END_MIN) {
    day = addDaysIso(day, 1);
    while (!isWorkday(day)) day = addDaysIso(day, 1);
  }
  return day;
}

export async function GET(request: NextRequest) {
  const auth = await requirePage(request, 'leasing_speed_to_lead');
  if ('error' in auth) return auth.error;
  const supabase = auth.supabase;

  const param = request.nextUrl.searchParams.get('end');
  const trend = request.nextUrl.searchParams.get('trend') === '1';
  const DAYS = Math.min(90, Math.max(1, Number(request.nextUrl.searchParams.get('days')) || DEFAULT_DAYS));
  const today = ctParts(new Date());
  const [ey, em, ed] = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param.split('-').map(Number) : [today.y, today.m, today.d];
  const startDate = new Date(Date.UTC(ey, em - 1, ed - (DAYS - 1)));
  const rangeStart = startDate.toISOString().slice(0, 10);
  const rangeEnd = new Date(Date.UTC(ey, em - 1, ed)).toISOString().slice(0, 10);
  const [y, m, d] = rangeStart.split('-').map(Number);
  const startUtc = ctToUtc(y, m, d, 0);
  const endUtc = ctToUtc(y, m, d + DAYS, 0);
  const callbackHorizon = new Date(endUtc.getTime() + 7 * 86_400_000);
  const now = new Date();

  const cols = 'id, call_sid, contact_number_norm, contact_number, contact_name, direction, call_type, call_at, duration_seconds, agent_name, justcall_line_name';
  const { data: inbound, error } = await fetchAllRows<CallRow>(() =>
    supabase.from('justcall_calls').select(cols)
      .eq('direction', 'Incoming').neq('call_type', 'blocked')
      .gte('call_at', startUtc.toISOString()).lt('call_at', endUtc.toISOString())
      .order('call_at', { ascending: true }),
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const phones = [...new Set(inbound.map((c) => c.contact_number_norm).filter(Boolean) as string[])];

  // Outgoing attempts (callbacks) and contact classification for those numbers, in chunks.
  const outgoing: CallRow[] = [];
  // Any other contact with the number after a missed call: answered inbound calls
  // (any time later, not just within the hour) and texts we sent.
  type Contact = { at: string; agent: string | null; via: 'their call' | 'text' | 'appfolio'; detail?: string | null };
  const otherContact = new Map<string, Contact[]>();
  const addContact = (p: string, c: Contact) => { if (!otherContact.has(p)) otherContact.set(p, []); otherContact.get(p)!.push(c); };
  const contacts = new Map<string, { source: string; source_id: string; first_name: string; company: string | null }>();
  for (let i = 0; i < phones.length; i += 150) {
    const chunk = phones.slice(i, i + 150);
    const [out, con, ans, txt, auto, afAct] = await Promise.all([
      fetchAllRows<CallRow>(() => supabase.from('justcall_calls').select(cols)
        .eq('direction', 'Outgoing').neq('call_type', 'failed').in('contact_number_norm', chunk)
        .gte('call_at', startUtc.toISOString()).lt('call_at', callbackHorizon.toISOString())
        .order('call_at', { ascending: true })),
      supabase.from('justcall_contact_sync').select('phone_norm, source, source_id, first_name, company').in('phone_norm', chunk),
      fetchAllRows<CallRow>(() => supabase.from('justcall_calls').select(cols)
        .eq('direction', 'Incoming').eq('call_type', 'answered').in('contact_number_norm', chunk)
        .gte('call_at', startUtc.toISOString()).lt('call_at', callbackHorizon.toISOString())
        .order('call_at', { ascending: true })),
      fetchAllRows<{ id: string; contact_number_norm: string; sms_at: string; agent_name: string | null }>(() => supabase.from('justcall_texts')
        .select('id, contact_number_norm, sms_at, agent_name').ilike('direction', 'out%').in('contact_number_norm', chunk)
        .gte('sms_at', startUtc.toISOString()).lt('sms_at', callbackHorizon.toISOString())
        .order('sms_at', { ascending: true })),
      // Texts the lead engine sent automatically (instant reply, nurture, tour reminders…).
      // They go out through JustCall under the API key owner's name, so they'd look like
      // a person texting — they are not contact by a human and must not count.
      fetchAllRows<{ external_id: string | null }>(() => supabase.from('lead_outbox')
        .select('external_id').eq('channel', 'sms').eq('status', 'sent').in('phone_norm', chunk)
        .gte('sent_at', startUtc.toISOString())),
      // AppFolio guest-card outbound activity (logged by trigger as the sync observes it).
      fetchAllRows<{ phone_norm: string; activity_type: string; observed_at: string }>(() => supabase.from('af_guest_card_activity')
        .select('phone_norm, activity_type, observed_at').in('phone_norm', chunk)
        .gte('observed_at', startUtc.toISOString()).lt('observed_at', callbackHorizon.toISOString())),
    ]);
    if (out.error) return NextResponse.json({ error: out.error.message }, { status: 500 });
    outgoing.push(...out.data);
    for (const a of ans.data) addContact(a.contact_number_norm!, { at: a.call_at, agent: a.agent_name, via: 'their call' });
    const automated = new Set(auto.data.map((a) => a.external_id).filter(Boolean));
    for (const t of txt.data) if (!automated.has(t.id)) addContact(t.contact_number_norm, { at: t.sms_at, agent: t.agent_name, via: 'text' });
    for (const a of afAct.data) addContact(a.phone_norm, { at: a.observed_at, agent: null, via: 'appfolio', detail: a.activity_type });
    for (const c of (con.data || []) as any[]) contacts.set(c.phone_norm, c);
  }
  // Which calls already have a JustCall AI transcript (fetched by sync-justcall?only=ai).
  const withTranscript = new Set<string>();
  const ids = inbound.map((c) => c.id);
  for (let i = 0; !trend && i < ids.length; i += 200) {
    const { data: ai } = await supabase.from('justcall_call_ai').select('call_id').eq('status', 'ready').in('call_id', ids.slice(i, i + 200));
    for (const a of (ai || []) as any[]) withTranscript.add(a.call_id);
  }

  for (const list of otherContact.values()) list.sort((a, b) => a.at.localeCompare(b.at));
  const contactAfter = (phone: string | null, at: Date) => (phone && otherContact.get(phone)?.find((c) => new Date(c.at) > at)) || null;

  // AppFolio links: prospects → their guest card, residents → their occupancy page.
  const guestCardUuid = new Map<string, string>(); // leasing_reports.id → guest_card_uuid
  const occupancyId = new Map<string, string>();   // tenant_id → occupancy_id
  if (!trend) {
    const all = [...contacts.values()];
    const prospectIds = all.filter((c) => c.source === 'prospect').map((c) => c.source_id);
    const tenantIds = all.filter((c) => c.source === 'tenant' || c.source === 'former_tenant').map((c) => Number(c.source_id)).filter(Number.isFinite);
    for (let i = 0; i < prospectIds.length; i += 200) {
      const { data: lr } = await supabase.from('leasing_reports').select('id, guest_card_uuid').in('id', prospectIds.slice(i, i + 200));
      for (const r of (lr || []) as any[]) if (r.guest_card_uuid) guestCardUuid.set(r.id, r.guest_card_uuid);
    }
    for (let i = 0; i < tenantIds.length; i += 200) {
      const { data: td } = await supabase.from('af_tenant_directory').select('tenant_id, occupancy_id').in('tenant_id', tenantIds.slice(i, i + 200));
      for (const r of (td || []) as any[]) if (r.occupancy_id) occupancyId.set(String(r.tenant_id), String(r.occupancy_id));
    }
  }
  const appfolioLink = (c: { source: string; source_id: string } | undefined) => {
    if (!c) return null;
    if (c.source === 'prospect' && guestCardUuid.has(c.source_id)) return { url: `${APPFOLIO_BASE}/crm/leasing/prospects/${guestCardUuid.get(c.source_id)}`, label: 'Guest card' };
    if ((c.source === 'tenant' || c.source === 'former_tenant') && occupancyId.has(c.source_id)) return { url: `${APPFOLIO_BASE}/occupancies/${occupancyId.get(c.source_id)}`, label: 'Tenant' };
    return null;
  };

  const outByPhone = new Map<string, CallRow[]>();
  for (const o of outgoing) {
    const k = o.contact_number_norm!;
    if (!outByPhone.has(k)) outByPhone.set(k, []);
    outByPhone.get(k)!.push(o);
  }

  const calls = inbound.map((c) => {
    const phone = c.contact_number_norm;
    const contact = phone ? contacts.get(phone) : undefined;
    // An unknown number calling the Leasing line is almost always a new prospect
    // who hasn't got a guest card yet.
    const source = contact?.source ?? (/leasing/i.test(c.justcall_line_name || '') ? 'new_leasing_caller' : 'unknown');
    const category: Category = source === 'tenant' ? 'resident'
      : source === 'prospect' || source === 'new_leasing_caller' ? 'prospect' : 'other';
    const label = contact ? splitLabel(contact.first_name, source) : { name: c.contact_name || displayPhone(phone), unit: null };
    const property = contact && contact.company && contact.company !== 'Vendor' ? contact.company : null;

    const at = new Date(c.call_at);
    const answered = c.call_type === 'answered';
    let status: Status = 'green';
    let callback: { at: string; agent: string | null; business_minutes: number; outcome: string; jc_id: string } | null = null;
    let waiting_minutes: number | null = null;
    let reached: Contact | null = null;
    if (!answered) {
      const next = (phone && outByPhone.get(phone)?.find((o) => new Date(o.call_at) > at)) || null;
      const other = contactAfter(phone, at);
      if (next) {
        const mins = businessMinutesBetween(at, new Date(next.call_at));
        callback = { at: next.call_at, agent: next.agent_name, business_minutes: Math.round(mins), outcome: next.call_type, jc_id: next.id };
        status = mins <= SLA_MIN ? 'yellow' : 'late';
      } else if (other) {
        reached = other;   // never called back, but contacted since (text / they got through later)
        status = 'late';
      } else {
        waiting_minutes = Math.round(businessMinutesBetween(at, now));
        status = waiting_minutes < SLA_MIN ? 'pending' : 'red';
      }
    }

    const ct = ctParts(at);
    return {
      id: c.call_sid,
      jc_id: c.id,                 // JustCall call id (transcript lookup)
      has_transcript: withTranscript.has(c.id),
      at: c.call_at,
      day: Math.round((Date.UTC(ct.y, ct.m - 1, ct.d) - Date.UTC(y, m - 1, d)) / 86_400_000), // 0 = first day of the range
      minute: ct.hh * 60 + ct.mm,  // Central minutes since midnight
      phone: displayPhone(phone),
      dial: phone && phone.length === 10 ? `+1${phone}` : null, // E.164 for the JustCall dialer
      name: label.name,
      unit: label.unit,
      category,
      source,                      // tenant | prospect | new_leasing_caller | former_tenant | vendor | unknown
      property,
      appfolio: appfolioLink(contact),
      line: c.justcall_line_name,
      outcome: MISSED.has(c.call_type) ? c.call_type : answered ? 'answered' : c.call_type,
      duration_seconds: c.duration_seconds,
      agent: c.agent_name,         // answered by (answered calls) / rang (missed)
      status,
      callback,
      waiting_minutes,
      phone_norm: phone,
      reached: reached as Contact | null, // contacted since without a callback (later answered call or text)
      group_id: c.call_sid,        // filled in below
      group_size: 1,
      group_status: status as Status,
    };
  });

  // Group repeat calls: calls from the same number within an hour of that
  // caller's first call count once in the metrics (each still gets its own
  // card). A group is green if any call in it was answered; otherwise it's
  // scored from its FIRST call to the first callback after it.
  const byPhone = new Map<string, typeof calls>();
  for (const c of calls) {
    if (!c.phone_norm) continue;
    if (!byPhone.has(c.phone_norm)) byPhone.set(c.phone_norm, []);
    byPhone.get(c.phone_norm)!.push(c);
  }
  for (const [phone, list] of byPhone) {
    list.sort((a, b) => a.at.localeCompare(b.at));
    let group: typeof calls = [];
    const close = () => {
      if (!group.length) return;
      const first = group[0];
      const start = new Date(first.at);
      let gs: Status;
      if (group.some((g) => g.status === 'green')) gs = 'green';
      else {
        const next = outByPhone.get(phone)?.find((o) => new Date(o.call_at) > start);
        if (next) gs = businessMinutesBetween(start, new Date(next.call_at)) <= SLA_MIN ? 'yellow' : 'late';
        else if (contactAfter(phone, start)) gs = 'late';
        else gs = businessMinutesBetween(start, now) < SLA_MIN ? 'pending' : 'red';
      }
      for (const g of group) {
        g.group_id = first.id; g.group_size = group.length; g.group_status = gs;
        // A missed call whose caller got through on a later call in the same
        // group was reached — show it green, with who picked up.
        if (g.status !== 'green') {
          const later = group.find((x) => x.status === 'green' && x.outcome === 'answered' && x.at > g.at);
          if (later) { g.status = 'green'; g.reached = { at: later.at, agent: later.agent, via: 'their call' }; g.callback = null; g.waiting_minutes = null; }
        }
      }
      group = [];
    };
    for (const c of list) {
      if (group.length && new Date(c.at).getTime() - new Date(group[0].at).getTime() > 3600_000) close();
      group.push(c);
    }
    close();
  }

  if (trend) {
    // One row per caller group (repeat calls within an hour count once), dated by the
    // workday its response clock starts on: a weekday call before 5 PM counts that day;
    // after 5 PM, on a weekend or on a company holiday it rolls to the next workday (same rule as the timers).
    const groups = calls.filter((c) => c.group_id === c.id).map((c) => ({
      date: clockStartDay(addDaysIso(rangeStart, c.day), c.minute), category: c.category, property: c.property, line: c.line, status: c.group_status,
    }));
    return NextResponse.json({ range_start: rangeStart, range_end: rangeEnd, groups },
      { headers: { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=120' } });
  }

  const properties = [...new Set(calls.map((c) => c.property).filter(Boolean) as string[])].sort();
  const lines = [...new Set(calls.map((c) => c.line).filter(Boolean) as string[])].sort();
  return NextResponse.json(
    { range_start: rangeStart, range_end: rangeEnd, days: DAYS, sla_minutes: SLA_MIN, workday: '9:15 AM–5:00 PM CT, Mon–Fri',
      calls: calls.map(({ phone_norm, ...rest }) => rest), properties, lines },
    { headers: { 'Cache-Control': 'private, max-age=10, stale-while-revalidate=20' } },
  );
}
