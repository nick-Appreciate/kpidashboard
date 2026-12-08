/**
 * /api/admin/lead-lifecycle/transcript?id=<JustCall call id>
 *
 * The JustCall AI transcript (speaker-separated, timestamped) and summary for
 * one call, as stored by sync-justcall?only=ai.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requirePage } from '../../../../../lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requirePage(request, 'leasing_speed_to_lead');
  if ('error' in auth) return auth.error;
  const id = request.nextUrl.searchParams.get('id');
  if (!id || !/^\d+$/.test(id)) return NextResponse.json({ error: 'id required' }, { status: 400 });

  const { data, error } = await auth.supabase.from('justcall_call_ai')
    .select('status, transcript, summary, customer_sentiment, fetched_at').eq('call_id', id).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const lines = Array.isArray(data?.transcript) ? (data!.transcript as any[]).map((l) => ({
    speaker: l.speaker_name || `Speaker ${l.speaker_id ?? ''}`.trim(),
    text: l.sentence || '',
    start: typeof l.timestamp?.starttime === 'number' ? l.timestamp.starttime : null,
  })) : [];
  return NextResponse.json(
    { status: data?.status ?? 'missing', summary: data?.summary ?? null, sentiment: data?.customer_sentiment ?? null, lines },
    { headers: { 'Cache-Control': 'private, max-age=300, stale-while-revalidate=600' } },
  );
}
