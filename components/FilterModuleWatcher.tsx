'use client';

import { usePathname } from 'next/navigation';
import { syncFilterModule } from '@/lib/persistentFilter';

// Rendered by the app shells on every page, so opening ANY other module —
// even one with no filters of its own, like the Dashboard — clears the
// previous module's saved list filters (lib/persistentFilter.ts). Runs during
// render (idempotent) so it happens before the page's own filters read.
export default function FilterModuleWatcher() {
  syncFilterModule(usePathname());
  return null;
}
