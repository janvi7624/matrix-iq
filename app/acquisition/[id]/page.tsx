import { use } from 'react';
import type { Metadata } from 'next';
import ProspectDetail from '@/components/acquisition/ProspectDetail';

export const metadata: Metadata = { title: 'Prospect · AI Client Acquisition' };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProspectDetail id={id} />;
}
