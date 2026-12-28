import { publicPageMarkdown } from '@/lib/publicSite/markdown';
import { publicPricingCatalog } from '@/lib/publicPricing';

// PUBLIC: the Markdown copy of a public page, at the page's own path under
// this prefix. proxy.ts sends "Accept: text/markdown" requests here. Published
// website text only (lib/publicSite/markdown.ts).
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path } = await params;
  const text = await publicPageMarkdown(`/${(path ?? []).join('/')}`, publicPricingCatalog);
  return new Response(text ?? '# Page not found\n', {
    status: text ? 200 : 404,
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept', 'Cache-Control': 'no-store' }
  });
}
