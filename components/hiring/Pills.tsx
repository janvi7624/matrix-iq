'use client';

import { BAND_LABEL, BAND_TONE, STAGE_LABEL, STAGE_TONE, type Band, type Stage } from '@/lib/hiring/pipeline';
import s from './hiring.module.css';

export function StagePill({ stage }: { stage: Stage }) {
  return <span className={`${s.pill} ${s[`tone-${STAGE_TONE[stage]}`]}`}>{STAGE_LABEL[stage]}</span>;
}

/** The match band, with the HR override shown in its place when there is one. */
export function BandPill({ band, override }: { band: Band | null; override?: Band | '' }) {
  const shown = override || band;
  if (!shown) return <span className={`${s.pill} ${s['tone-neutral']}`}>Not scored</span>;
  return (
    <span className={`${s.pill} ${s[`tone-${BAND_TONE[shown]}`]}`} title={override ? 'Set by HR (overrides the AI)' : 'AI recommendation — advisory'}>
      {BAND_LABEL[shown]}
      {override ? ' · HR' : ''}
    </span>
  );
}

export function ScoreValue({ score }: { score: number | null }) {
  if (score === null || score === undefined) return <span className={s.muted}>—</span>;
  return (
    <span className={s.score}>
      {Math.round(score)}
      <small>/100</small>
    </span>
  );
}

export function Pill({ tone = 'neutral', children }: { tone?: 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'accent'; children: React.ReactNode }) {
  return <span className={`${s.pill} ${s[`tone-${tone}`]}`}>{children}</span>;
}
