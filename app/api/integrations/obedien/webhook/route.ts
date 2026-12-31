import { NextRequest, NextResponse } from 'next/server';
import { obedienWebhookSecrets } from '@/lib/obedien/config';
import { applyConsentEvent, parseConsentEvent, verifyObedienSignature } from '@/lib/obedien/events';

// PUBLIC (no session) — Obedien tells us a consent changed (a "processor" in
// Obedien, docs/obedien.md). In proxy.ts PUBLIC_PATHS: Obedien carries no
// MatrixIQ session, and the signature over the raw body IS the authenticity
// check, so nothing in the body is read before it passes.
//
// Any answer but 200 makes Obedien send the event again later (1 min … 12 h),
// which is what we want when the database is briefly away. The body holds
// personal data: it is never logged.
export async function POST(request: NextRequest) {
  const secrets = obedienWebhookSecrets();
  if (!secrets.length) return NextResponse.json({ error: 'Obedien is not configured' }, { status: 503 });

  const raw = await request.text();
  if (!verifyObedienSignature(raw, request.headers.get('x-obedien-signature'), secrets)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const event = parseConsentEvent(raw);
  if (!event) return NextResponse.json({ error: 'Invalid event' }, { status: 422 });
  if (event === 'skip') return NextResponse.json({ ok: true });
  try {
    return NextResponse.json({ ok: true, result: await applyConsentEvent(event) });
  } catch (error) {
    console.error(`[obedien] event ${event.id} not applied:`, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Not applied, please retry' }, { status: 500 });
  }
}
