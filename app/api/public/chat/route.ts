import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { answerVisitor } from '@/lib/chat/public/answer';
import { PUBLIC_MESSAGE_MAX, PUBLIC_REPLY_MAX, PUBLIC_TURNS_MAX } from '@/lib/chat/public/limits';
import { isSameOriginRequest } from '@/lib/chat/sameOrigin';
import { publicPricingCatalog } from '@/lib/publicPricing';
import { getClientIp } from '@/lib/requestIp';
import { runAsOrg } from '@/lib/tenant/context';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

// POST /api/public/chat — the website assistant, for visitors who are not
// signed in. Answers from the published website text (lib/chat/public). The
// organization is fixed on the server: it is the one that runs the website,
// and only its AI settings are read. Never takes an organization, a user or a
// record from the request, and never looks one up. Nothing is stored.

export const dynamic = 'force-dynamic';

const Body = z.object({
  message: z.string().trim().min(1).max(PUBLIC_MESSAGE_MAX),
  locale: z.enum(['en', 'hi', 'gu']).default('en'),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(PUBLIC_REPLY_MAX) })).max(PUBLIC_TURNS_MAX).default([])
});

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request.headers)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  try {
    const answer = await runAsOrg(NANTA_ORG_ID, async () => {
      const [ai, catalog] = await Promise.all([getAiSettings(), publicPricingCatalog()]);
      return answerVisitor({ ...body.data, ip: getClientIp(request) || 'unknown', ai, catalog, signal: request.signal });
    });
    return NextResponse.json(answer, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('[public-chat] failed:', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'Something went wrong. Please call or email us instead.' }, { status: 500 });
  }
}
