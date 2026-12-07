import { redirect } from 'next/navigation';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import PlatformLoginView from '@/components/platform/PlatformLoginView';

export default async function PlatformLoginPage() {
  if (await getPlatformViewerFromCookies()) redirect('/platform');
  return <PlatformLoginView />;
}
