import { WELL_KNOWN_CARD, PUBLIC_CORS } from '@/lib/publicSite/mcp';

export function GET() {
  return new Response(JSON.stringify(WELL_KNOWN_CARD), {
    headers: { ...PUBLIC_CORS, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
  });
}
