'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarClock } from 'lucide-react';
import Modal, { ModalCancelButton } from '@/components/ui/Modal';
import CommonButton from '@/components/ui/CommonButton';
import Input from '@/components/ui/Input';
import { useToast } from '@/components/ui/ToastProvider';
import type { ServiceState } from '@/lib/platform/serviceLifecycle';
import { addDays, formatIstDate, istDate } from '@/lib/dailyReportTime';
import { Section } from './ui';
import styles from './platform.module.css';
import s from './servicePeriod.module.css';

// Organization → Overview → "Service period": when the trial or subscription
// ends, what happens then, and "Renew or extend"
// (PUT /api/platform/organizations/<id>/service-period).

interface Props {
  orgId: string;
  orgName: string;
  state: ServiceState;
  paused: boolean;
  canEdit: boolean;
}

function explain(state: ServiceState): string {
  const name = state.kind === 'trial' ? 'trial' : 'subscription';
  if (!state.endsOn || !state.stopsOn) return 'No end date is set, so service doesn’t stop by itself.';
  const ends = formatIstDate(state.endsOn);
  const lastDay = formatIstDate(addDays(state.stopsOn, -1));
  if (state.phase === 'current') return `The ${name} runs until ${ends}. After that there are 7 days to renew, with a daily reminder to the organization’s admins, before service stops.`;
  if (state.phase === 'grace') return `The ${name} ended on ${ends}. Everything still works until ${lastDay}, and the organization’s admins are reminded every day. Renew it to keep service on.`;
  return `The ${name} ended on ${ends} and wasn’t renewed, so nobody in this organization can sign in. Its data is kept. Renew it to turn service back on at once.`;
}

export default function ServicePeriodCard({ orgId, orgName, state, paused, canEdit }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'trial' | 'subscription'>('subscription');
  const [endsOn, setEndsOn] = useState('');
  const [noEnd, setNoEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = istDate(new Date());

  function start() {
    setKind('subscription');
    setNoEnd(false);
    setError('');
    // A month on from the later of today and the current end date.
    setEndsOn(addDays(state.endsOn && state.endsOn > today ? state.endsOn : today, 30));
    setOpen(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/organizations/${orgId}/service-period`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, endsOn: kind === 'subscription' && noEnd ? null : endsOn })
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      const data = await response?.json().catch(() => ({}));
      setError(data?.error || 'Could not save the service period.');
      return;
    }
    setOpen(false);
    toast.success(`Service period saved for ${orgName}.`);
    router.refresh();
  }

  const tone = state.phase === 'stopped' ? s.stopped : state.phase === 'grace' ? s.grace : '';
  return (
    <Section
      title="Service period"
      icon={CalendarClock}
      actions={canEdit && !paused ? <button type="button" className={tone ? styles.primary : styles.secondary} onClick={start}>Renew or extend</button> : undefined}
    >
      <div className={`${s.state} ${tone}`} role={tone ? 'status' : undefined}>
        {tone && <AlertTriangle size={16} aria-hidden="true" />}
        <span>{paused ? 'This organization is paused. Resume it to change its service period.' : explain(state)}</span>
      </div>
      {open && (
        <Modal
          title={`Renew or extend ${orgName}`}
          ariaLabel={`Renew or extend ${orgName}`}
          onClose={() => setOpen(false)}
          dismissible={!busy}
          footer={
            <>
              <ModalCancelButton onClick={() => setOpen(false)} disabled={busy}>Cancel</ModalCancelButton>
              <CommonButton variant="primary" type="submit" form="service-period-form" loading={busy} loadingLabel="Saving…">Save</CommonButton>
            </>
          }
        >
          <form id="service-period-form" className={s.form} onSubmit={save}>
            <fieldset className={s.kinds}>
              <legend>This organization is on</legend>
              <label><input type="radio" name="sp-kind" checked={kind === 'subscription'} onChange={() => setKind('subscription')} /> A subscription</label>
              <label><input type="radio" name="sp-kind" checked={kind === 'trial'} onChange={() => setKind('trial')} /> A free trial</label>
            </fieldset>
            <div className={styles.field}>
              <label htmlFor="sp-ends">Last day of service</label>
              <Input id="sp-ends" type="date" min={today} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} disabled={kind === 'subscription' && noEnd} required={!(kind === 'subscription' && noEnd)} />
              <span className={styles.hint}>After this day there are 7 more days to renew before service stops. A paid subscription invoice moves this date by itself.</span>
            </div>
            {kind === 'subscription' && (
              <label className={s.check}><input type="checkbox" checked={noEnd} onChange={(e) => setNoEnd(e.target.checked)} /> No end date (service never stops by itself)</label>
            )}
            {error && <div className={styles.error} role="alert">{error}</div>}
          </form>
        </Modal>
      )}
    </Section>
  );
}
