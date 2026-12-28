'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import { useToast } from '@/components/ui/ToastProvider';
import { JOB_STATUS_LABEL, type JobAction, type JobStatus } from '@/lib/hiring/pipeline';
import { Pill } from './Pills';
import s from './hiring.module.css';

export const JOB_STATUS_TONE: Record<JobStatus, 'neutral' | 'success' | 'warning' | 'danger'> = { draft: 'neutral', active: 'success', paused: 'warning', closed: 'danger' };
export const JOB_ACTION_LABEL: Record<JobAction, string> = { publish: 'Publish', pause: 'Pause', activate: 'Re-open', close: 'Close' };

export function JobStatusPill({ status }: { status: JobStatus }) {
  return <Pill tone={JOB_STATUS_TONE[status]}>{JOB_STATUS_LABEL[status]}</Pill>;
}

export function careersLink(slug: string): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/careers/${slug}`;
}

/** A read-only field with a copy button — application links, embed codes, keys. */
export function CopyField({ value, label, multiline = false }: { value: string; label: string; multiline?: boolean }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} copied`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy — select the text and copy it manually.');
    }
  }
  if (multiline) {
    return (
      <div className={s.stack} style={{ gap: 6 }}>
        <pre className={s.code} aria-label={label}>{value}</pre>
        <div>
          <CommonButton size="sm" variant="outlined" leadingIcon={<Copy size={14} />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</CommonButton>
        </div>
      </div>
    );
  }
  return (
    <div className={s.copyRow}>
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <CommonButton size="sm" variant="outlined" leadingIcon={<Copy size={14} />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</CommonButton>
    </div>
  );
}
