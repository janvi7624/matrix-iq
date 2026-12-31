'use client';

import { FormEvent, useRef, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { ArrowLeft, CheckCircle2, Clock, Mail, Phone, Sparkles } from 'lucide-react';
import { CONTACT_CONSENT_TEXT, INDUSTRY_OPTIONS, INTEREST_OPTIONS, SITE, TEAM_SIZE_OPTIONS } from '@/lib/landingContent';
import ConsentCollector, { type CollectorHandle, type CollectorStatus } from './ConsentCollector';
import { SiteFooter } from './LandingPage';
import SiteHeader from './SiteHeader';
import { usePublicScene } from '@/components/landing/publicScene';
import base from './landing.module.css';
import styles from './requestDemo.module.css';
import Select from '@/components/ui/Select';
import type { CollectorConfig } from '@/lib/obedien/config';
import type { QuoteRequestSelection, QuoteRequestSummary } from '@/lib/quoteRequest';

const EMPTY = {
  name: '',
  company: '',
  designation: '',
  mobile: '',
  email: '',
  city: '',
  industry: '',
  teamSize: '',
  interests: [] as string[],
  preferredDate: '',
  message: '',
  consent: false,
  website: '' // honeypot
};

// WebMCP: an agent in the visitor's browser can fill in this form. It is never
// sent automatically (no toolautosubmit), and the consent box is left out, so a
// person agrees and presses the button.
const AGENT_FORM = {
  toolname: 'fill_demo_request',
  tooldescription: 'Fill in the MatrixIQ demo request form. The visitor reviews it, agrees to be contacted and sends it.'
};

/** Obedien's answers that the visitor can fix by looking again and pressing send. */
const TRY_AGAIN: Record<string, string> = {
  FLOW_CHANGED: 'The consent options were just updated. Please review them and send again.',
  TICKET_EXPIRED: 'That took too long. Please send it again.',
  RATE_LIMITED: 'Too many attempts. Please wait a moment and send it again.'
};

export default function RequestDemoPage({
  quote = null,
  collector = null
}: {
  quote?: { selection: QuoteRequestSelection; summary: QuoteRequestSummary } | null;
  /** The Obedien consent form; null = our own checkbox. */
  collector?: CollectorConfig | null;
}) {
  usePublicScene('request-demo');
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [collectorStatus, setCollectorStatus] = useState<CollectorStatus>('loading');
  const collectorRef = useRef<CollectorHandle>(null);
  /** The email the consent choice was saved for, so a second try does not save it again. */
  const consentSavedFor = useRef('');
  // If Obedien can't be reached, our own checkbox takes over: a request is never lost to it.
  const collectorOn = !!collector && collectorStatus !== 'unavailable';

  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };

  function showOwnCheckbox(): false {
    setCollectorStatus('unavailable');
    setErrors({ consent: 'Please tick this box, then send again.' });
    return false;
  }

  /** Saves the visitor's choices in Obedien. False = not saved; the form says what to do. */
  async function saveConsent(): Promise<boolean> {
    const consentForm = collectorRef.current;
    const email = form.email.trim().toLowerCase();
    if (consentSavedFor.current && consentSavedFor.current === email) return true;
    if (consentSavedFor.current) {
      consentSavedFor.current = '';
      consentForm?.startOver();
      setErrors({ consent: 'You changed your email. Please choose your consent options again.' });
      return false;
    }
    if (!consentForm || collectorStatus !== 'ready') {
      setErrors({ consent: 'The consent options are still loading. Please try again in a moment.' });
      return false;
    }
    if (consentForm.requiredMissing()) {
      setErrors({ consent: 'Please agree to the required option so we can reply to you.' });
      return false;
    }
    const res = await fetch('/api/public/demo-request/consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form)
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 400 || res.status === 429) {
      setErrors(data.fields || {});
      setError(data.error || 'Could not send your request.');
      return false;
    }
    if (!res.ok) return showOwnCheckbox();
    if (!data.assertion) return true;
    try {
      if ((await consentForm.save(data.assertion)) === 'reject') {
        consentForm.startOver();
        setErrors({ consent: 'Please agree to be contacted so we can reply to you.' });
        return false;
      }
      consentSavedFor.current = email;
      return true;
    } catch (err) {
      const message = TRY_AGAIN[(err as { code?: string }).code || ''];
      if (!message) return showOwnCheckbox();
      setError(message);
      return false;
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      if (collectorOn && !(await saveConsent())) return;
      const request = collectorOn ? { ...form, consent: true, consentRecorded: true } : form;
      const res = await fetch('/api/public/demo-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quote ? { ...request, quote: quote.selection } : request)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(data.fields || {});
        setError(data.error || 'Could not send your request.');
        return;
      }
      setDone(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setError('Could not reach the server. Please call or email us.');
    } finally {
      setBusy(false);
    }
  }

  const field = (k: 'name' | 'company' | 'designation' | 'mobile' | 'email' | 'city', label: string, opts: { required?: boolean; type?: string; auto?: string; placeholder?: string } = {}) => (
    <label className={styles.field}>
      <span>{label}{opts.required && <em> *</em>}</span>
      <input
        name={k}
        type={opts.type || 'text'}
        autoComplete={opts.auto}
        placeholder={opts.placeholder}
        value={form[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={!!errors[k]}
        className={errors[k] ? styles.invalid : ''}
        required={opts.required}
      />
      {errors[k] && <small className={styles.err}>{errors[k]}</small>}
    </label>
  );

  return (
    <div className={base.page}>
      <SiteHeader current="request-demo" />

      <main className={styles.main}>
        <div className={base.glowA} aria-hidden />
        <div className={styles.layout}>
          <aside className={styles.aside}>
            <Link href="/" className={styles.back}><ArrowLeft size={16} /> Back to home</Link>
            <span className={base.badge}><Sparkles size={14} /> Free walkthrough</span>
            <h1 className={styles.title}>See MatrixIQ on <span>your</span> workflow.</h1>
            <p className={styles.lead}>Tell us a little about your team. We will map your sales, delivery and back-office process onto MatrixIQ — live, in about 30 minutes.</p>
            <ul className={styles.perks}>
              <li><CheckCircle2 size={18} /> Personalised to your departments</li>
              <li><CheckCircle2 size={18} /> AI lead intelligence, quotations, projects, HR & accounts</li>
              <li><Clock size={18} /> We reply within one working day</li>
            </ul>
            <div className={styles.contact}>
              <a href={SITE.phoneHref}><Phone size={16} /> {SITE.phoneDisplay}</a>
              <a href={`mailto:${SITE.email}`}><Mail size={16} /> {SITE.email}</a>
            </div>
          </aside>

          <section className={styles.card} aria-live="polite">
            {done ? (
              <div className={styles.done}>
                <CheckCircle2 size={56} />
                <h2>Request received!</h2>
                <p>Thank you, {form.name.split(' ')[0]}. {quote ? 'We will send your quotation shortly.' : 'Our team will contact you shortly to fix a time.'} A confirmation is on its way to <strong>{form.email}</strong>.</p>
                <div className={base.heroCtas} style={{ justifyContent: 'center' }}>
                  <Link href="/" className={base.ghostBtnLg}>Back to home</Link>
                </div>
              </div>
            ) : (
              <form onSubmit={submit} noValidate {...AGENT_FORM}>
                <h2 className={styles.formTitle}>{quote ? 'Request a quotation' : 'Request a demo'}</h2>
                {quote && (
                  <div className={styles.quoteBox}>
                    <strong>Your selection</strong>
                    <dl>
                      {quote.summary.rows.map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                    </dl>
                    <Link href="/pricing#build" className={styles.quoteEdit}>Change selection</Link>
                  </div>
                )}
                <div className={styles.grid}>
                  {field('name', 'Full name', { required: true, auto: 'name' })}
                  {field('company', 'Company', { required: true, auto: 'organization' })}
                  {field('mobile', 'Mobile', { required: true, type: 'tel', auto: 'tel', placeholder: '+91' })}
                  {field('email', 'Work email', { required: true, type: 'email', auto: 'email' })}
                  {field('designation', 'Designation', { auto: 'organization-title' })}
                  {field('city', 'City', { auto: 'address-level2' })}
                  <label className={styles.field}>
                    <span>Industry</span>
                    <Select name="industry" value={form.industry} onChange={(e) => set('industry', e.target.value)}>
                      <option value="">Select…</option>
                      {INDUSTRY_OPTIONS.map((i) => <option key={i} value={i}>{i}</option>)}
                    </Select>
                  </label>
                  <label className={styles.field}>
                    <span>Team size</span>
                    <Select name="teamSize" value={form.teamSize} onChange={(e) => set('teamSize', e.target.value)}>
                      <option value="">Select…</option>
                      {TEAM_SIZE_OPTIONS.map((t) => <option key={t} value={t}>{t} people</option>)}
                    </Select>
                  </label>
                  <label className={styles.field}>
                    <span>Preferred demo date</span>
                    <input name="preferredDate" type="date" value={form.preferredDate} min={new Date().toISOString().slice(0, 10)} onChange={(e) => set('preferredDate', e.target.value)} />
                  </label>
                </div>

                <fieldset className={styles.interests}>
                  <legend>What would you like to see?</legend>
                  <div className={styles.chips}>
                    {INTEREST_OPTIONS.map((o) => {
                      const on = form.interests.includes(o);
                      return (
                        <label key={o} className={`${styles.chip} ${on ? styles.chipOn : ''}`}>
                          <input type="checkbox" checked={on} onChange={() => set('interests', on ? form.interests.filter((x) => x !== o) : [...form.interests, o])} />
                          {on ? '✓' : '+'} {o}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <label className={styles.field}>
                  <span>Anything we should know?</span>
                  <textarea name="message" rows={3} value={form.message} onChange={(e) => set('message', e.target.value)} placeholder="Your current tools, team structure, what slows you down…" />
                </label>

                {/* Honeypot — hidden from people, filled by bots. */}
                <label className={styles.hp} aria-hidden>
                  Website
                  <input tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => set('website', e.target.value)} />
                </label>

                {collector && collectorOn ? (
                  <ConsentCollector ref={collectorRef} config={collector} onStatus={setCollectorStatus} />
                ) : (
                  <label className={styles.consent}>
                    <input type="checkbox" checked={form.consent} onChange={(e) => set('consent', e.target.checked)} />
                    <span>{CONTACT_CONSENT_TEXT}</span>
                  </label>
                )}
                {errors.consent && <small className={styles.err}>{errors.consent}</small>}

                {error && <p className={styles.formError} role="alert">{error}</p>}

                <button type="submit" className={`${base.primaryBtnLg} ${styles.submit}`} disabled={busy}>
                  {busy ? 'Sending…' : quote ? 'Request my quotation' : 'Request my demo'}
                </button>
              </form>
            )}
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
