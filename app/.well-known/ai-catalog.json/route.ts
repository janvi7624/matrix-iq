import { AI_CATALOG, PUBLIC_CORS } from '@/lib/publicSite/mcp';

export function GET() {
  return new Response(JSON.stringify(AI_CATALOG), {
    headers: { ...PUBLIC_CORS, 'Content-Type': 'application/ai-catalog+json', 'Cache-Control': 'public, max-age=3600' }
  });
}
