'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import styles from './platform.module.css';

/** Re-runs the server-side health checks without a full page reload. */
export default function HealthRefreshButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button type="button" className={styles.secondary} disabled={pending} onClick={() => startTransition(() => router.refresh())}>
      {pending ? 'Checking…' : 'Check again'}
    </button>
  );
}
