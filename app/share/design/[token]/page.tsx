import type { Metadata } from 'next';
import DesignSharePage from '@/components/interior/DesignSharePage';

// PUBLIC — see proxy.ts. Everything is fetched client-side from
// /api/public/design-share/<token>, which does the token check.
export const metadata: Metadata = { title: 'Interior design proposal', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <DesignSharePage token={token} />;
}
