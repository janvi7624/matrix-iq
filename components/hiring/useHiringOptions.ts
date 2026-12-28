'use client';

import { useEffect, useState } from 'react';
import type { HiringAccess } from '@/lib/hiring/access';
import type { JobStatus, Thresholds } from '@/lib/hiring/pipeline';
import { hx } from './hiringApi';

export interface HiringOptions {
  access: HiringAccess;
  viewer: { id: string; name: string };
  thresholds: Thresholds;
  jobs: { id: string; title: string; job_code: string; status: JobStatus }[];
  departments: { id: string; name: string }[];
  users: { id: string; name: string; department?: string; designation?: string }[];
}

/** Pickers shared by the Hiring screens (jobs, departments, people). Loaded once per screen. */
export function useHiringOptions(): { options: HiringOptions | null; error: string | null; reload: () => void } {
  const [options, setOptions] = useState<HiringOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    hx<HiringOptions>('/api/hr/hiring/options')
      .then((o) => live && setOptions(o))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [tick]);
  return { options, error, reload: () => setTick((n) => n + 1) };
}
