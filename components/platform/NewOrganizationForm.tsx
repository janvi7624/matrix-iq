'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { ORG_LOGO_RULES } from '@/lib/orgBrandingShared';
import { checkLogoFile } from './checkLogoFile';
import ModulePlanBuilder from '@/components/pricing/ModulePlanBuilder';
import PriceSummary from '@/components/pricing/PriceSummary';
import { useModulePlan } from '@/components/pricing/useModulePlan';
import { DEFAULT_MODULE_PRICING, type ModuleBill, type ModulePricingCatalog } from '@/lib/platform/modulePricing';
import styles from './platform.module.css';

// "Add organization" (docs/platform-multi-tenancy-design.md §8). On success it
// shows the new organization's sign-in address and the first admin's
// temporary password once (it is also emailed to them).

interface Props {
  /** null = prices can't be read now, so nothing can be created. */
  catalog: ModulePricingCatalog | null;
  /** The subscription request it is made from. */
  request: { id: string; bill: ModuleBill; company: string; name: string; email: string; phone: string } | null;
  defaultTrialDays: number;
  baseDomain: string;
}

const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

const NO_CATALOG: ModulePricingCatalog = { modules: [], settings: DEFAULT_MODULE_PRICING, yearlyDiscountPct: 0, gstRate: 0 };

export default function NewOrganizationForm({ catalog, request, defaultTrialDays, baseDomain }: Props) {
  const plan = useModulePlan(catalog ?? NO_CATALOG);
  const [form, setForm] = useState({
    name: request?.company ?? '', legalName: '', slug: slugify(request?.company ?? ''), trialDays: String(defaultTrialDays),
    gstin: '', address: '', contactPhone: request?.phone ?? '', adminName: request?.name ?? '', adminEmail: request?.email ?? '', adminUsername: 'admin'
  });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; loginUrl: string; adminUsername: string; tempPassword: string } | null>(null);
  // The logo is uploaded right after the organization is created (the upload
  // route needs its id). It shows beside the organization's name in their sidebar.
  const [logo, setLogo] = useState<File | null>(null);
  const logoPreview = useMemo(() => (logo ? URL.createObjectURL(logo) : null), [logo]);
  const [logoError, setLogoError] = useState('');
  const [logoUploadFailed, setLogoUploadFailed] = useState('');

  // Free the preview URL when the logo changes or the form goes away.
  useEffect(() => () => {
    if (logoPreview) URL.revokeObjectURL(logoPreview);
  }, [logoPreview]);

  async function chooseLogo(file: File) {
    const problem = await checkLogoFile(file);
    setLogoError(problem ?? '');
    setLogo(problem ? null : file);
  }

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value, ...(key === 'name' && !slugTouched ? { slug: slugify(value) } : {}) }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!logo) {
      setLogoError(logoError || 'Upload the organization logo.');
      setError('Upload the organization logo (section 2).');
      return;
    }
    if (!request && plan.problem) {
      setError(`${plan.problem} (section 3)`);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/platform/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, trialDays: Number(form.trialDays) || 0, ...(request ? { requestId: request.id } : { subscription: plan.selection }) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Could not create the organization.');
      // The organization exists now; a failed logo upload must not hide the
      // admin's one-time password, so it is reported on the success screen.
      const body = new FormData();
      body.append('logo', logo);
      const upload = await fetch(`/api/platform/organizations/${data.id}/logo`, { method: 'POST', body }).catch(() => null);
      if (!upload?.ok) {
        const uploadData = await upload?.json().catch(() => ({}));
        setLogoUploadFailed(uploadData?.error || 'The logo could not be uploaded.');
      }
      setDone(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the organization.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className={styles.success}>
        <strong>{form.name} is ready.</strong>
        <div>Sign-in address: <span className={styles.code}>{done.loginUrl}</span></div>
        <div>First admin username: <span className={styles.code}>{done.adminUsername}</span></div>
        <div>Temporary password: <span className={styles.code}>{done.tempPassword}</span> — shown once; it was also emailed to {form.adminEmail}. They must change it on first sign-in.</div>
        {logoUploadFailed && (
          <div className={styles.error}>{logoUploadFailed} Upload it again from the organization&apos;s Branding tab.</div>
        )}
        <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
          <Link href={`/platform/organizations/${done.id}`} className={styles.primary}>Open organization</Link>
          <Link href="/platform/organizations" className={styles.secondary}>Back to list</Link>
        </div>
      </div>
    );
  }

  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={submit} noValidate>
      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.section}>1. Company</div>
      <div className={styles.field}>
        <label htmlFor="o-name">Organization name *</label>
        <input id="o-name" value={form.name} onChange={set('name')} placeholder="Acme Systems" autoFocus />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-legal">Legal name</label>
        <input id="o-legal" value={form.legalName} onChange={set('legalName')} placeholder="Acme Systems Pvt Ltd" />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-slug">Short name *</label>
        <input id="o-slug" value={form.slug} onChange={(e) => { setSlugTouched(true); setForm((f) => ({ ...f, slug: slugify(e.target.value) })); }} placeholder="acme" />
        <span className={styles.hint}>
          {baseDomain
            ? `Signs in at ${form.slug || 'acme'}.${baseDomain}`
            : `Starts every username in this organization — e.g. ${form.slug || 'acme'}.admin, ${form.slug || 'acme'}.ravi. Everyone signs in at the same MatrixIQ address.`}
        </span>
      </div>
      <div className={styles.field}>
        <label htmlFor="o-gstin">GSTIN</label>
        <input id="o-gstin" value={form.gstin} onChange={set('gstin')} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="o-address">Address</label>
        <textarea id="o-address" rows={2} value={form.address} onChange={set('address')} />
      </div>

      <div className={styles.section}>2. Logo</div>
      <div className={`${styles.fieldWide} ${styles.logoBox}`}>
        <div className={styles.logoPreview} style={{ width: 96, height: 96 }}>
          {logoPreview ? (
            // eslint-disable-next-line @next/next/no-img-element -- local preview of the chosen file
            <img src={logoPreview} alt="Logo preview" />
          ) : (
            <span className={styles.muted}>No logo</span>
          )}
        </div>
        <label className={styles.secondary} style={{ cursor: 'pointer' }}>
          {logo ? 'Change logo' : 'Upload logo *'}
          <input
            type="file"
            accept={ORG_LOGO_RULES.mimeTypes.join(',')}
            hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) chooseLogo(f); e.target.value = ''; }}
          />
        </label>
        <span className={styles.hint} style={{ flexBasis: '100%' }}>
          {ORG_LOGO_RULES.hint} Shown beside the organization&apos;s name in their app&apos;s sidebar, and on their login page, emails and PDFs.
        </span>
        {logoError && <div className={styles.error}>{logoError}</div>}
      </div>

      <div className={styles.section}>3. Subscription</div>
      <div className={styles.field}>
        <label htmlFor="o-trial">Trial days</label>
        <input id="o-trial" type="number" min={0} max={365} value={form.trialDays} onChange={set('trialDays')} />
        <span className={styles.hint}>0 = active straight away (paid / contract).</span>
      </div>
      <div className={styles.fieldWide}>
        {request ? (
          <div style={{ maxWidth: 420 }}><PriceSummary bill={request.bill} title="From the customer’s request" /></div>
        ) : catalog ? (
          <ModulePlanBuilder plan={plan} disabled={busy} />
        ) : (
          <div className={styles.error}>Module prices can’t be read right now, so an organization can’t be added.</div>
        )}
      </div>

      <div className={styles.section}>4. First admin</div>
      <div className={styles.field}>
        <label htmlFor="o-admin-name">Name *</label>
        <input id="o-admin-name" value={form.adminName} onChange={set('adminName')} />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-admin-email">Email *</label>
        <input id="o-admin-email" type="email" value={form.adminEmail} onChange={set('adminEmail')} />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-admin-user">Username *</label>
        <div className={styles.prefixInput}>
          <span>{form.slug || 'shortname'}.</span>
          <input id="o-admin-user" value={form.adminUsername} onChange={set('adminUsername')} />
        </div>
        <span className={styles.hint}>Signs in as <strong>{form.slug || 'shortname'}.{form.adminUsername || 'admin'}</strong></span>
      </div>
      <div className={styles.field}>
        <label htmlFor="o-phone">Phone</label>
        <input id="o-phone" value={form.contactPhone} onChange={set('contactPhone')} />
      </div>

      <div className={styles.actions}>
        <Link href="/platform/organizations" className={styles.secondary}>Cancel</Link>
        <button className={styles.primary} type="submit" disabled={busy || (!catalog && !request)}>{busy ? 'Creating…' : 'Create organization'}</button>
      </div>
    </form>
  );
}
