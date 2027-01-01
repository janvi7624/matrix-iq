'use client';

import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import ModulePlanBuilder from '@/components/pricing/ModulePlanBuilder';
import PriceSummary from '@/components/pricing/PriceSummary';
import { useModulePlan } from '@/components/pricing/useModulePlan';
import { SITE } from '@/lib/landingContent';
import type { ModulePricingCatalog } from '@/lib/platform/modulePricing';
import base from './landing.module.css';
import form from './requestDemo.module.css';
import styles from './pricing.module.css';

// /pricing: pick modules, users, storage and billing, then send the request.
// Only what was picked is sent; the server works the price out again.

const EMPTY = { name: '', company: '', mobile: '', email: '', message: '', consent: false, website: '' };
type Field = 'name' | 'company' | 'mobile' | 'email';

export default function PricingBuilder({ catalog }: { catalog: ModulePricingCatalog }) {
  const plan = useModulePlan(catalog);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/public/demo-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, subscription: plan.selection })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setErrors(data.fields || {});
        setError(data.error || 'Could not send your request.');
        return;
      }
      setDone(true);
    } catch {
      setError('Could not reach the server. Please call or email us.');
    } finally {
      setBusy(false);
    }
  }

  const input = (key: Field, label: string, type: string, auto: string) => (
    <label className={form.field}>
      <span>{label}<em> *</em></span>
      <input name={key} type={type} autoComplete={auto} value={values[key]} onChange={(e) => set(key, e.target.value)} aria-invalid={!!errors[key]} className={errors[key] ? form.invalid : ''} required />
      {errors[key] && <small className={form.err}>{errors[key]}</small>}
    </label>
  );

  return (
    <section className={styles.build} id="build" aria-label="Build your subscription">
      <div className={base.container}>
        <ModulePlanBuilder
          plan={plan}
          actions={
            <>
              <button type="button" className={base.primaryBtnLg} disabled={!!plan.problem} onClick={() => { setDone(false); setError(''); setOpen(true); }}>Request this subscription</button>
              <p className={styles.buildNote}>No card needed. Our team checks your request and contacts you; nothing is charged before you confirm.</p>
            </>
          }
        />
      </div>
      {open && (
        <Modal title={done ? 'Request received' : 'Request this subscription'} ariaLabel="Request this subscription" onClose={() => setOpen(false)} dismissible={!busy}>
          <div className={base.page} style={{ minHeight: 0, background: 'none' }}>
            {done ? (
              <div className={form.done}>
                <CheckCircle2 size={48} />
                <p>Thank you, {values.name.split(' ')[0]}. Our team will contact you shortly. A confirmation is on its way to <strong>{values.email}</strong>.</p>
              </div>
            ) : (
              <form onSubmit={submit} noValidate>
                <PriceSummary bill={plan.bill} title="Your selection" />
                <div className={form.grid} style={{ marginTop: 18 }}>
                  {input('name', 'Full name', 'text', 'name')}
                  {input('company', 'Company', 'text', 'organization')}
                  {input('mobile', 'Mobile', 'tel', 'tel')}
                  {input('email', 'Work email', 'email', 'email')}
                </div>
                <label className={form.field} style={{ marginTop: 18 }}>
                  <span>Anything we should know?</span>
                  <textarea name="message" rows={3} value={values.message} onChange={(e) => set('message', e.target.value)} />
                </label>
                {/* Honeypot — hidden from people, filled by bots. */}
                <label className={form.hp} aria-hidden>
                  Website
                  <input tabIndex={-1} autoComplete="off" value={values.website} onChange={(e) => set('website', e.target.value)} />
                </label>
                <label className={form.consent}>
                  <input type="checkbox" checked={values.consent} onChange={(e) => set('consent', e.target.checked)} />
                  <span>I agree to be contacted by {SITE.company} about MatrixIQ.</span>
                </label>
                {errors.consent && <small className={form.err}>{errors.consent}</small>}
                {error && <p className={form.formError} role="alert">{error}</p>}
                <button type="submit" className={`${base.primaryBtnLg} ${form.submit}`} disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
              </form>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
