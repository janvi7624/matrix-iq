import { SERVER_CARD, PUBLIC_CORS } from '@/lib/publicSite/mcp';

export function GET() {
  return new Response(JSON.stringify(SERVER_CARD), {
    headers: { ...PUBLIC_CORS, 'Content-Type': 'application/mcp-server-card+json', 'Cache-Control': 'public, max-age=3600' }
  });
}
