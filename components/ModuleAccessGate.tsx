'use client';

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { ShieldOff } from 'lucide-react';
import EmptyState from './ui/EmptyState';
import CommonButton from './ui/CommonButton';
import { useShellData } from '@/lib/shellDataStore';
import { isPathBlocked, modulePath } from '@/lib/modulePathGate';

// Refuses a feature's page when it is switched off for the organization, or
// the signed-in person's department may not see it (Module Manager → Departments, Department Master → Features), even
// when it is opened by URL rather than from the menu. Uses the sidebar
// payload the shell already loads once per sign-in; until it arrives the page
// renders as normal (its own API still decides what data comes back).
export default function ModuleAccessGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const { sidebar } = useShellData();
  const blocked = useMemo(() => {
    const blockedPaths = sidebar?.blockedPaths ?? [];
    if (!blockedPaths.length) return false;
    return isPathBlocked(pathname, blockedPaths, (sidebar?.modules ?? []).map((m) => modulePath(m.href)));
  }, [pathname, sidebar]);

  if (!blocked) return <>{children}</>;
  return (
    <EmptyState
      icon={ShieldOff}
      title="This feature is not available"
      message="Your administrator hasn't turned this feature on for you. Ask them if you need it."
      action={
        <CommonButton variant="primary" href="/">
          Go to dashboard
        </CommonButton>
      }
    />
  );
}
