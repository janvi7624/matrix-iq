import { NextRequest, NextResponse } from 'next/server';
import { takeRateLimitSlots } from '@/lib/platform/rateLimits';
import { MCP_PROTOCOL_VERSIONS, PUBLIC_CORS, answerMcp } from '@/lib/publicSite/mcp';
import { publicPageMarkdown } from '@/lib/publicSite/markdown';
import { publicPricingCatalog } from '@/lib/publicPricing';
import { getClientIp } from '@/lib/requestIp';

// PUBLIC (no session): the website's read-only MCP server. It returns
// published website text and never reads a cookie, a user or an organization.
export const dynamic = 'force-dynamic';

const LIMIT = { max: 120, windowMs: 60 * 1000 };
const MAX_BODY = 16 * 1024;

const rpcError = (status: number, code: number, message: string) =>
  NextResponse.json({ jsonrpc: '2.0', id: null, error: { code, message } }, { status, headers: PUBLIC_CORS });

export async function POST(request: NextRequest) {
  const version = request.headers.get('mcp-protocol-version');
  if (version && !MCP_PROTOCOL_VERSIONS.includes(version)) return rpcError(400, -32600, 'Unsupported protocol version');
  if (Number(request.headers.get('content-length')) > MAX_BODY) return rpcError(413, -32600, 'Request too large');
  const raw = await request.text();
  if (raw.length > MAX_BODY) return rpcError(413, -32600, 'Request too large');
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return rpcError(400, -32700, 'Parse error');
  }
  try {
    if (!(await takeRateLimitSlots([`public-mcp:${getClientIp(request) || 'unknown'}`], LIMIT))) return rpcError(429, -32000, 'Too many requests');
    const reply = await answerMcp(message, (path) => publicPageMarkdown(path, publicPricingCatalog));
    if (!reply) return new NextResponse(null, { status: 202, headers: PUBLIC_CORS });
    return NextResponse.json(reply, { headers: { ...PUBLIC_CORS, 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[public-mcp] failed:', error instanceof Error ? error.name : 'unknown');
    return rpcError(500, -32603, 'Internal error');
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: PUBLIC_CORS });
}

// GET would open a server-to-client stream, which this server does not offer.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { ...PUBLIC_CORS, Allow: 'POST, OPTIONS' } });
}
