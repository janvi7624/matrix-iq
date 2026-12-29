'use client';

import { useEffect } from 'react';
import { useLinkStatus } from 'next/link';
import { pageLoading } from '@/lib/pendingPage';
import { modulePath } from '@/lib/modulePathGate';

/** Inside a link: reports its page as loading from the click until it is shown. Renders nothing. */
export default function LinkPending({ href }: { href: string }) {
  const { pending } = useLinkStatus();
  useEffect(() => {
    if (!pending || !href.startsWith('/')) return;
    const path = modulePath(href);
    // A tab or filter of the page already open is not a new page.
    if (path === window.location.pathname) return;
    return pageLoading(path);
  }, [pending, href]);
  return null;
}
