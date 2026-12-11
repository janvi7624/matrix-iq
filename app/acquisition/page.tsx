import type { Metadata } from 'next';
import AcquisitionWorkspace from '@/components/acquisition/AcquisitionWorkspace';

export const metadata: Metadata = { title: 'AI Client Acquisition' };

export default function Page() {
  return <AcquisitionWorkspace />;
}
