import { createClient } from 'jsr:@supabase/supabase-js@2';

// Syncs JustCall call logs into public.justcall_calls, the source for
// time-to-first-warm-contact. A warm contact = Outgoing + Answered.
//
// Invoke: GET ?days=7  (default 7; API only serves the last ~3 months / 90d).
// Auth to JustCall is a plain colon-joined "api_key:api_secret" Authorization
// header (NOT Basic/Bearer), per https://developer.justcall.io/reference/authentication.md

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const jcKey = Deno.env.get('JUSTCALL_API_KEY') || '';
const jcSecret = Deno.env.get('JUSTCALL_API_SECRET') || '';

const supabase = createClient(supabaseUrl, supabaseKey);

// Last 10 digits — matches leasing_reports.phone like "(314) 325-9520".
function normPhone(v: unknown): string | null {
  if (!v) return null;
  const digits = String(v).replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : (digits || null);
}

// Combine JustCall's UTC call_date + call_time into an ISO timestamp.
function callAt(row: any): string | null {
  const d = row.call_date || row.date || null;
  const t = row.call_time || row.time || null;
  if (!d) return null;
  const iso = t ? `${d}T${t}Z` : `${d}T00:00:00Z`;
  const parsed = new Date(iso);
  return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

async function fetchCallsPage(fromDatetime: string, page: number): Promise<any[]> {
  const url = new URL('https://api.justcall.io/v2.1/calls');
  url.searchParams.set('from_datetime', fromDatetime);
  url.searchParams.set('per_page', '100');
  url.searchParams.set('page', String(page));

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'Authorization': `${jcKey}:${jcSecret}`,
      'Accept': 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`JustCall API error ${res.status}: ${body.slice(0, 300)}`);
  }
  const json = await res.json();
  // v2.1 list endpoints return { data: [...] }; be tolerant of shape.
  return json.data || json.calls || (Array.isArray(json) ? json : []);
}

// SMS log → public.justcall_texts. Same shape the justcall-webhook writes for
// sms.sent / sms.received, so the poll backfills anything the webhook missed.
// Texts pagination is 0-indexed (current_page: 0 on the first page).
function textRecord(row: any) {
  const d = row.sms_date || null;
  const t = row.sms_time || null;
  const at = d ? new Date(t ? `${d}T${t}Z` : `${d}T00:00:00Z`) : null;
  return {
    id: String(row.id),
    contact_number: row.contact_number ?? null,
    contact_number_norm: normPhone(row.contact_number),
    contact_name: row.contact_name || null,
    justcall_number: row.justcall_number ?? null,
    justcall_number_norm: normPhone(row.justcall_number),
    justcall_line_name: row.justcall_line_name ?? null,
    direction: row.direction ?? row.sms_info?.direction ?? null,
    body: row.sms_info?.body ?? row.body ?? null,
    is_mms: (row.sms_info?.is_mms ?? row.is_mms) === 'yes' || (row.sms_info?.is_mms ?? row.is_mms) === true,
    sms_at: at && !isNaN(at.getTime()) ? at.toISOString() : null,
    agent_id: row.agent_id != null ? String(row.agent_id) : null,
    agent_name: row.agent_name || null,
    agent_email: row.agent_email || null,
    delivery_status: row.delivery_status ?? null,
    synced_at: new Date().toISOString(),
  };
}

async function syncTexts(fromDatetime: string): Promise<number> {
  const all: any[] = [];
  for (let page = 0; page < 50; page++) {
    const url = new URL('https://api.justcall.io/v2.1/texts');
    url.searchParams.set('from_datetime', fromDatetime);
    url.searchParams.set('per_page', '100');
    url.searchParams.set('page', String(page));
    const res = await fetch(url.toString(), { headers: { 'Authorization': `${jcKey}:${jcSecret}`, 'Accept': 'application/json' } });
    if (!res.ok) throw new Error(`JustCall texts API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const rows = (await res.json()).data || [];
    all.push(...rows);
    if (rows.length < 100) break;
  }
  const records = all.filter((r) => r?.id != null).map(textRecord);
  for (let i = 0; i < records.length; i += 100) {
    const { error } = await supabase.from('justcall_texts').upsert(records.slice(i, i + 100), { onConflict: 'id' });
    if (error) throw new Error(JSON.stringify(error));
  }
  return records.length;
}

// Diagnostic: list every phone number + every user on the JustCall
// account so we can prove the poll (which is un-filtered by number)
// covers everything. Invoke: ?probe=inventory
/** Diagnostic — list every JustCall number + user on the account. */
async function fetchInventory(): Promise<any> {
  const headers = { 'Authorization': `${jcKey}:${jcSecret}`, 'Accept': 'application/json' };
  // NOTE JustCall v2.1 pagination is 0-indexed. page=1 returns empty data.
  const numbers = await fetch('https://api.justcall.io/v2.1/phone-numbers?per_page=100&page=0', { headers }).then(r => r.json());
  const users = await fetch('https://api.justcall.io/v2.1/users?per_page=100&page=0', { headers }).then(r => r.json());
  return { numbers, users };
}

// JustCall AI (transcript + summary) → public.justcall_call_ai.
// Invoke: ?only=ai — works through justcall_call_ai_todo, newest first,
// paced for JustCall's 30 req/min burst limit (shared with other jobs).
async function syncCallAi(limit = 25): Promise<Record<string, number>> {
  const headers = { 'Authorization': `${jcKey}:${jcSecret}`, 'Accept': 'application/json' };
  const { data: todo, error } = await supabase.from('justcall_call_ai_todo')
    .select('id').order('call_at', { ascending: false }).limit(limit);
  if (error) throw new Error(`todo: ${error.message}`);
  const tally: Record<string, number> = { ready: 0, empty: 0, error: 0 };
  const deadline = Date.now() + 110_000;
  for (const row of todo || []) {
    if (Date.now() > deadline) { tally.stopped_at_time_budget = 1; break; }
    const res = await fetch(`https://api.justcall.io/v2.1/calls_ai/${encodeURIComponent(row.id)}?fetch_transcription=true&fetch_summary=true&fetch_action_items=false&fetch_ai_insights=false&fetch_smart_chapters=false`, { headers });
    if (res.status === 429) { tally.rate_limited = 1; break; }
    const burst = Number(res.headers.get('x-rate-limit-burst-remaining'));
    let body: any = null;
    try { body = await res.json(); } catch { /* non-JSON */ }
    const d = body?.data ?? body;
    const { data: prev } = await supabase.from('justcall_call_ai').select('attempts').eq('call_id', row.id).maybeSingle();
    const attempts = (prev?.attempts ?? 0) + 1;
    let rec: Record<string, unknown>;
    if (res.ok && Array.isArray(d?.call_transcription) && d.call_transcription.length) {
      rec = { status: 'ready', transcript: d.call_transcription, summary: d.call_summary || null, customer_sentiment: d.customer_sentiment || null, last_error: null };
    } else if (res.ok || res.status === 404) {
      rec = { status: 'empty', last_error: res.ok ? 'no transcript yet' : 'not found' };
    } else {
      rec = { status: 'error', last_error: `${res.status}: ${JSON.stringify(body).slice(0, 200)}` };
    }
    tally[rec.status as string]++;
    const { error: upErr } = await supabase.from('justcall_call_ai').upsert({ call_id: row.id, attempts, fetched_at: new Date().toISOString(), ...rec }, { onConflict: 'call_id' });
    if (upErr) throw new Error(`upsert: ${upErr.message}`);
    if (Number.isFinite(burst) && burst < 6) await new Promise((r) => setTimeout(r, 20_000));
    else await new Promise((r) => setTimeout(r, 2200));
  }
  return tally;
}

Deno.serve(async (req: Request) => {
  try {
    if (!jcKey || !jcSecret) {
      return new Response(JSON.stringify({
        success: false,
        error: 'JUSTCALL_API_KEY / JUSTCALL_API_SECRET not set in edge function secrets.',
      }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }

    const url = new URL(req.url);

    if (url.searchParams.get('only') === 'ai') {
      const tally = await syncCallAi();
      return new Response(JSON.stringify({ success: true, ai: tally }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.searchParams.get('probe') === 'inventory') {
      const inv = await fetchInventory();
      return new Response(JSON.stringify(inv, null, 2), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    const days = Math.max(1, Math.min(90, parseInt(url.searchParams.get('days') || '7', 10)));
    const fromDatetime = new Date(Date.now() - days * 86_400_000)
      .toISOString().slice(0, 19).replace('T', ' '); // "yyyy-mm-dd hh:mm:ss"

    // Page through results until a short page signals the end.
    // JustCall v2.1 pagination is 0-indexed — starting at 1 skipped the
    // newest 100 calls on every run (they only landed ~a day later).
    const all: any[] = [];
    for (let page = 0; page < 50; page++) {
      const rows = await fetchCallsPage(fromDatetime, page);
      all.push(...rows);
      if (rows.length < 100) break;
    }

    const records = all.map((row: any) => ({
      id: String(row.id ?? row.call_sid),
      call_sid: row.call_sid ?? null,
      contact_number: row.contact_number ?? null,
      contact_number_norm: normPhone(row.contact_number),
      contact_name: row.contact_name ?? null,
      justcall_number: row.justcall_number ?? null,
      justcall_number_norm: normPhone(row.justcall_number),
      justcall_line_name: row.justcall_line_name ?? null,
      direction: row.call_info?.direction ?? row.direction ?? null,
      call_type: row.call_info?.type ?? row.type ?? null,
      call_at: callAt(row),
      duration_seconds: row.call_duration?.total_duration ?? row.duration ?? null,
      agent_id: row.agent_id != null ? String(row.agent_id) : null,
      agent_name: row.agent_name ?? null,
      agent_email: row.agent_email ?? null,
      recording: row.call_info?.recording ?? row.recording ?? null,
      synced_at: new Date().toISOString(),
    })).filter((r: any) => r.id && r.id !== 'undefined');

    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase
        .from('justcall_calls')
        .upsert(batch, { onConflict: 'id', ignoreDuplicates: false });
      if (error) throw new Error(JSON.stringify(error));
    }

    const textsProcessed = await syncTexts(fromDatetime);

    return new Response(JSON.stringify({
      success: true,
      syncedAt: new Date().toISOString(),
      from_datetime: fromDatetime,
      rowsProcessed: records.length,
      textsProcessed,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (error: any) {
    return new Response(JSON.stringify({ success: false, error: error?.message || String(error) }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
});
