'use client';

import { useCallback, useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import ErrorState from '@/components/ui/ErrorState';
import { SkeletonForm } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import type { HiringAccess } from '@/lib/hiring/access';
import type { HiringSettings } from '@/lib/hiring/settingsStore';
import { AI_ADVISORY_NOTE, BAND_LABEL } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import { Pill } from './Pills';
import { errorMessage, formatDateTime, hx } from './hiringApi';
import s from './hiring.module.css';

interface Payload {
  settings: HiringSettings;
  ai: { aiEnabled: boolean; configuredProvider: string; providers: { name: 'anthropic' | 'openai'; hasKey: boolean }[] };
  canApproveAiProviders: boolean;
}

const PROVIDER_LABEL: Record<string, string> = { anthropic: 'Anthropic (Claude)', openai: 'OpenAI' };

export default function HiringSettingsView({ access }: { access: HiringAccess }) {
  const toast = useToast();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string | boolean | string[]>>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fill = (p: Payload) => {
    setData(p);
    const st = p.settings;
    setForm({
      strongThreshold: String(st.thresholds.strong),
      potentialThreshold: String(st.thresholds.potential),
      weightSkills: String(st.weights.skills),
      weightExperience: String(st.weights.experience),
      weightQualification: String(st.weights.qualification),
      autoAnalyze: st.autoAnalyze,
      sendApplicationConfirmation: st.sendApplicationConfirmation,
      careersEnabled: st.careersEnabled,
      careersHeadline: st.careersHeadline,
      careersIntro: st.careersIntro,
      aiApprovedProviders: st.aiApprovedProviders
    });
  };

  const load = useCallback(async () => {
    try {
      const res = await hx<Payload>('/api/hr/hiring/settings');
      fill(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const str = (k: string) => String(form[k] ?? '');
  const bool = (k: string) => Boolean(form[k]);
  const setV = (k: string, v: string | boolean | string[]) => setForm((f) => ({ ...f, [k]: v }));
  const approved = (form.aiApprovedProviders as string[]) || [];
  const weightSum = Number(str('weightSkills')) + Number(str('weightExperience')) + Number(str('weightQualification'));

  async function save() {
    setBusy(true);
    setFormError(null);
    try {
      const body: Record<string, unknown> = {
        strongThreshold: Number(str('strongThreshold')),
        potentialThreshold: Number(str('potentialThreshold')),
        weightSkills: Number(str('weightSkills')),
        weightExperience: Number(str('weightExperience')),
        weightQualification: Number(str('weightQualification')),
        autoAnalyze: bool('autoAnalyze'),
        sendApplicationConfirmation: bool('sendApplicationConfirmation'),
        careersEnabled: bool('careersEnabled'),
        careersHeadline: str('careersHeadline'),
        careersIntro: str('careersIntro')
      };
      if (data?.canApproveAiProviders) body.aiApprovedProviders = approved;
      fill(await hx<Payload>('/api/hr/hiring/settings', { method: 'PATCH', json: body }));
      toast.success('Hiring settings saved');
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const usable = data ? data.ai.providers.filter((p) => p.hasKey && approved.includes(p.name)) : [];

  return (
    <AppShell title="Hiring settings" subtitle="AI screening, match bands and the careers page">
      <HiringNav access={access} />
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !data ? (
        <SkeletonForm fields={8} />
      ) : (
        <div className={s.stack} style={{ maxWidth: 900 }}>
          {formError ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{formError}</div> : null}

          <section className={s.card}>
            <div className={s.cardHead}>
              <div>
                <h2 className={s.cardTitle}>AI resume screening</h2>
                <p className={s.cardSub}>{AI_ADVISORY_NOTE}</p>
              </div>
              {data.ai.aiEnabled && usable.length ? <Pill tone="success">Ready</Pill> : <Pill tone="warning">Not running</Pill>}
            </div>
            {!data.ai.aiEnabled ? (
              <div className={`${s.notice} ${s.noticeWarn}`} style={{ marginBottom: 12 }}>AI features are switched off for this organization. An admin can turn them on in AI Settings.</div>
            ) : null}
            {data.ai.aiEnabled && !usable.length ? (
              <div className={`${s.notice} ${s.noticeWarn}`} style={{ marginBottom: 12 }}>
                No approved provider with an API key — resumes are stored but not analysed. {data.canApproveAiProviders ? 'Approve a provider below.' : 'Ask an admin to approve a provider.'}
              </div>
            ) : null}
            <div className={s.form}>
              <div>
                <div className={s.field} style={{ marginBottom: 6 }}>Providers approved to receive candidate resumes</div>
                {data.ai.providers.map((p) => (
                  <label key={p.name} className={s.check} style={{ marginBottom: 6 }}>
                    <input
                      type="checkbox"
                      checked={approved.includes(p.name)}
                      disabled={!data.canApproveAiProviders}
                      onChange={(e) => setV('aiApprovedProviders', e.target.checked ? [...approved, p.name] : approved.filter((x) => x !== p.name))}
                    />
                    <span>
                      {PROVIDER_LABEL[p.name] || p.name} {p.hasKey ? <Pill tone="success">API key set</Pill> : <Pill tone="danger">No API key on the server</Pill>}
                      {data.ai.configuredProvider === p.name ? <span className={s.muted}> · selected in AI Settings</span> : null}
                    </span>
                  </label>
                ))}
                <span className={s.hint}>
                  Resumes contain personal data; only an admin can approve a provider. Groq is never used for candidate data.
                  {!data.canApproveAiProviders ? ' You can see this setting but not change it.' : ''}
                </span>
              </div>
              <label className={s.check}>
                <input type="checkbox" checked={bool('autoAnalyze')} onChange={(e) => setV('autoAnalyze', e.target.checked)} />
                Analyse every new application automatically
              </label>
            </div>
          </section>

          <section className={s.card}>
            <h2 className={s.cardTitle} style={{ marginBottom: 4 }}>Match bands</h2>
            <p className={s.cardSub} style={{ marginBottom: 12 }}>
              {BAND_LABEL.strong}: {str('strongThreshold')}+ · {BAND_LABEL.potential}: {str('potentialThreshold')}–{Number(str('strongThreshold')) - 1} · {BAND_LABEL.low}: below {str('potentialThreshold')}
            </p>
            <div className={s.formGrid}>
              <label className={s.field}>
                {BAND_LABEL.strong} from
                <input type="number" min={1} max={100} value={str('strongThreshold')} onChange={(e) => setV('strongThreshold', e.target.value)} />
              </label>
              <label className={s.field}>
                {BAND_LABEL.potential} from
                <input type="number" min={0} max={99} value={str('potentialThreshold')} onChange={(e) => setV('potentialThreshold', e.target.value)} />
              </label>
            </div>
            <h3 className={s.cardTitle} style={{ margin: '16px 0 4px' }}>Overall score weights</h3>
            <p className={s.cardSub} style={{ marginBottom: 12 }}>
              The overall score is computed from the three AI sub-scores with these weights (must total 100 — now {weightSum}). Changes apply to analyses run from now on.
            </p>
            <div className={s.grid3}>
              <label className={s.field}>
                Skills %
                <input type="number" min={0} max={100} value={str('weightSkills')} onChange={(e) => setV('weightSkills', e.target.value)} />
              </label>
              <label className={s.field}>
                Experience %
                <input type="number" min={0} max={100} value={str('weightExperience')} onChange={(e) => setV('weightExperience', e.target.value)} />
              </label>
              <label className={s.field}>
                Qualifications %
                <input type="number" min={0} max={100} value={str('weightQualification')} onChange={(e) => setV('weightQualification', e.target.value)} />
              </label>
            </div>
          </section>

          <section className={s.card}>
            <h2 className={s.cardTitle} style={{ marginBottom: 12 }}>Careers page and candidate emails</h2>
            <div className={s.form}>
              <label className={s.check}>
                <input type="checkbox" checked={bool('careersEnabled')} onChange={(e) => setV('careersEnabled', e.target.checked)} />
                Publish the careers page and accept online applications
              </label>
              <label className={s.check}>
                <input type="checkbox" checked={bool('sendApplicationConfirmation')} onChange={(e) => setV('sendApplicationConfirmation', e.target.checked)} />
                Email applicants a confirmation when their application arrives
              </label>
              <label className={s.field}>
                Careers page headline
                <input value={str('careersHeadline')} onChange={(e) => setV('careersHeadline', e.target.value)} maxLength={160} placeholder="Careers at your company" />
              </label>
              <label className={s.field}>
                Introduction
                <textarea value={str('careersIntro')} onChange={(e) => setV('careersIntro', e.target.value)} maxLength={2000} rows={4} />
              </label>
              <p className={s.muted}>Shortlist, interview, selection and rejection emails are sent only when HR ticks “Email the candidate” while taking that action.</p>
            </div>
          </section>

          <div className={s.actions}>
            <CommonButton variant="primary" onClick={save} loading={busy} disabled={busy}>Save settings</CommonButton>
            {data.settings.updatedAt ? <span className={s.muted}>Last saved {formatDateTime(data.settings.updatedAt)}</span> : null}
          </div>
        </div>
      )}
    </AppShell>
  );
}
