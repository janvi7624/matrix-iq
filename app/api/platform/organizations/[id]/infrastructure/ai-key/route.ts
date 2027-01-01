import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isUuid } from '@/lib/db';
import { ORG_AI_PROVIDERS, orgAiKeyProblem } from '@/lib/chat/orgAiKeyShared';
import { checkOrgAiKey, listOrgAiKeys, removeOrgAiKey, saveOrgAiKey } from '@/lib/chat/orgAiKeys';
import { SecretUnavailableError } from '@/lib/infrastructure/secrets';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

// This organization's own AI key for its staff chatbot (lib/chat/orgAiKeys.ts).
// PUT { provider, key } saves or replaces it; DELETE { provider } goes back to
// NANTA's key. The key is encrypted into the vault and never returned or logged.

const Provider = z.enum(ORG_AI_PROVIDERS);
const Save = z.strictObject({ provider: Provider, key: z.string().trim().max(500) });
const Remove = z.strictObject({ provider: Provider });

async function open(request: NextRequest, params: Promise<{ id: string }>) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  if (id === NANTA_ORG_ID) return NextResponse.json({ error: 'NANTA uses the keys set on the server.' }, { status: 409 });
  return { auth, id };
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await open(request, params);
  if (g instanceof NextResponse) return g;
  const body = Save.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Choose the AI company and enter its API key.' }, { status: 400 });
  const { provider, key } = body.data;
  const problem = orgAiKeyProblem(provider, key);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const check = await checkOrgAiKey(provider, key);
  if (check === 'refused') return NextResponse.json({ error: 'The AI company refused this key. Nothing was changed.' }, { status: 400 });
  try {
    await saveOrgAiKey(g.id, provider, key, g.auth.viewer.email);
  } catch (error) {
    if (error instanceof SecretUnavailableError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  await g.auth.audit('Chatbot AI key saved', g.id, { provider, confirmedByProvider: check === 'ok' });
  return NextResponse.json({ keys: await listOrgAiKeys(g.id), confirmed: check === 'ok' });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await open(request, params);
  if (g instanceof NextResponse) return g;
  const body = Remove.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Choose the AI company.' }, { status: 400 });
  await removeOrgAiKey(g.id, body.data.provider);
  await g.auth.audit('Chatbot AI key removed', g.id, { provider: body.data.provider });
  return NextResponse.json({ keys: await listOrgAiKeys(g.id) });
}
