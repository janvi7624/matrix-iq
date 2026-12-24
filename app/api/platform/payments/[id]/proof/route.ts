import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findPayment } from '@/lib/platform/billing';
import { getPlatformFile, safeServeHeaders } from '@/lib/fileStorage';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const payment = isUuid(id) ? await findPayment(id) : null;
  const file = payment?.proof ? await getPlatformFile(payment.organization_id, payment.proof.pathname) : null;
  if (!payment?.proof || !file) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  return new NextResponse(file.blob, { headers: { ...safeServeHeaders(file.contentType, payment.proof.name), 'Cache-Control': 'private, no-store' } });
}
