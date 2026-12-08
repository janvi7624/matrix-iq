'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ORG_LOGO_RULES, POWERED_BY, type OrgBranding, type OrgBrandingInput } from '@/lib/orgBrandingShared';
import { checkLogoFile } from './checkLogoFile';
import styles from './platform.module.css';

// Organization → Branding: logo, the name shown across their app, colour,
// email sender name and the letterhead printed on their PDFs. "Powered by
// MatrixIQ" is always added and isn't editable here.

interface Loaded {
  stored: OrgBrandingInput;
  resolved: OrgBranding;
}

async function fetchBranding(orgId: string): Promise<Loaded | null> {
  try {
    const response = await fetch(`/api/platform/organizations/${orgId}/branding`, { cache: 'no-store' });
    return response.ok ? ((await response.json()) as Loaded) : null;
  } catch {
    return null;
  }
}

function toForm(stored: OrgBrandingInput) {
  const lh = stored.letterhead ?? {};
  return {
    displayName: stored.displayName ?? '',
    primaryColor: stored.primaryColor ?? '',
    emailSenderName: stored.emailSenderName ?? '',
    legalName: lh.legalName ?? '',
    addressLines: (lh.addressLines ?? []).join('\n'),
    gstin: lh.gstin ?? '',
    pan: lh.pan ?? '',
    stateName: lh.stateName ?? '',
    phone: lh.phone ?? '',
    email: lh.email ?? '',
    website: lh.website ?? ''
  };
}

export default function BrandingEditor({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const [resolved, setResolved] = useState<OrgBranding | null>(null);
  const [form, setForm] = useState<ReturnType<typeof toForm> | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchBranding(orgId).then((data) => {
      if (!data) {
        setError('Could not load branding.');
        return;
      }
      setResolved(data.resolved);
      setForm(toForm(data.stored));
    });
  }, [orgId]);

  if (!form || !resolved) return <p className={styles.muted}>{error || 'Loading…'}</p>;

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setError('');
    setMessage('');
    const response = await fetch(`/api/platform/organizations/${orgId}/branding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: form.displayName,
        primaryColor: form.primaryColor,
        emailSenderName: form.emailSenderName,
        letterhead: {
          legalName: form.legalName,
          addressLines: form.addressLines,
          gstin: form.gstin,
          pan: form.pan,
          stateName: form.stateName,
          phone: form.phone,
          email: form.email,
          website: form.website
        }
      })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Could not save.');
      return;
    }
    setResolved(data.resolved);
    setMessage('Saved. Their app, login page, emails and documents use it from now on.');
  }

  async function uploadLogo(file: File) {
    setError('');
    setMessage('');
    const problem = await checkLogoFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    const body = new FormData();
    body.append('logo', file);
    const response = await fetch(`/api/platform/organizations/${orgId}/logo`, { method: 'POST', body });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Could not upload the logo.');
      return;
    }
    setResolved(data.resolved);
    setMessage('Logo updated.');
  }

  async function removeLogo() {
    setBusy(true);
    const response = await fetch(`/api/platform/organizations/${orgId}/logo`, { method: 'DELETE' });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (response.ok) {
      setResolved(data.resolved);
      setMessage('Logo removed — the organization name is shown instead.');
    }
  }

  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={save} noValidate>
      {error && <div className={styles.error}>{error}</div>}
      {message && <div className={`${styles.success} ${styles.fieldWide}`}>{message}</div>}

      <div className={styles.section}>Preview</div>
      <div className={styles.fieldWide}>
        <div className={styles.previewHeader} style={{ background: resolved.primaryColor }}>
          {resolved.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- uploaded logo from our own route
            <img src={resolved.logoUrl} alt="" />
          ) : null}
          <strong>{resolved.displayName}</strong>
          <span style={{ marginLeft: 'auto', fontSize: 12, opacity: 0.85 }}>{POWERED_BY}</span>
        </div>
      </div>

      <div className={styles.section}>Logo</div>
      <div className={`${styles.fieldWide} ${styles.logoBox}`}>
        <div className={styles.logoPreview} style={{ width: 96, height: 96 }}>
          {resolved.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- uploaded logo from our own route
            <img src={resolved.logoUrl} alt={`${resolved.displayName} logo`} />
          ) : (
            <span className={styles.muted}>No logo</span>
          )}
        </div>
        {canEdit && (
          <>
            <label className={styles.secondary} style={{ cursor: 'pointer' }}>
              Upload logo
              <input type="file" accept={ORG_LOGO_RULES.mimeTypes.join(',')} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.target.value = ''; }} />
            </label>
            {resolved.logoUrl && <button type="button" className={styles.secondary} onClick={removeLogo} disabled={busy}>Remove</button>}
            <span className={styles.hint}>{ORG_LOGO_RULES.hint} Shown beside the organization&apos;s name in their app&apos;s sidebar.</span>
          </>
        )}
      </div>

      <div className={styles.section}>Name & colour</div>
      <div className={styles.field}>
        <label htmlFor="b-name">Display name</label>
        <input id="b-name" value={form.displayName} onChange={set('displayName')} placeholder={resolved.displayName} disabled={!canEdit} />
        <span className={styles.hint}>Shown in their app header, dashboard, login page and emails.</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="b-color">Brand colour</label>
        <input id="b-color" value={form.primaryColor} onChange={set('primaryColor')} placeholder="#dc2626" disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-sender">Email sender name</label>
        <input id="b-sender" value={form.emailSenderName} onChange={set('emailSenderName')} placeholder={resolved.emailSenderName} disabled={!canEdit} />
      </div>

      <div className={styles.section}>Letterhead (PDFs: quotations, POs, challans, vouchers)</div>
      <div className={styles.field}>
        <label htmlFor="b-legal">Legal name</label>
        <input id="b-legal" value={form.legalName} onChange={set('legalName')} placeholder={resolved.letterhead.legalName} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-gstin">GSTIN</label>
        <input id="b-gstin" value={form.gstin} onChange={set('gstin')} placeholder={resolved.letterhead.gstin} disabled={!canEdit} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="b-address">Address (one line per row)</label>
        <textarea id="b-address" rows={4} value={form.addressLines} onChange={set('addressLines')} placeholder={resolved.letterhead.addressLines.join('\n')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-state">State</label>
        <input id="b-state" value={form.stateName} onChange={set('stateName')} placeholder={resolved.letterhead.stateName || 'Gujarat, Code : 24'} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-pan">PAN</label>
        <input id="b-pan" value={form.pan} onChange={set('pan')} placeholder={resolved.letterhead.pan} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-phone">Phone</label>
        <input id="b-phone" value={form.phone} onChange={set('phone')} placeholder={resolved.letterhead.phone} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-email">Email</label>
        <input id="b-email" value={form.email} onChange={set('email')} placeholder={resolved.letterhead.email} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="b-web">Website</label>
        <input id="b-web" value={form.website} onChange={set('website')} placeholder={resolved.letterhead.website} disabled={!canEdit} />
      </div>
      <p className={`${styles.hint} ${styles.fieldWide}`}>Empty fields keep the value shown in grey. Every page and document also shows “{POWERED_BY}”.</p>

      {canEdit && (
        <div className={styles.actions}>
          <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save branding'}</button>
        </div>
      )}
    </form>
  );
}
