'use client';

import { useState } from 'react';
import Drawer from '@/components/ui/Drawer';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import {
  ACTIVITY_TYPE_LABEL,
  CONVERTED_STATUS,
  PRIORITY_LABEL,
  RATING_LABEL,
  RELATED_LABEL,
  addDays,
  fullName,
  stageOf,
  todayIso,
  type Account,
  type Activity,
  type ActivityPriority,
  type ActivityType,
  type Campaign,
  type Contact,
  type CrmData,
  type Deal,
  type Lead,
  type LeadRating,
  type RelatedType
} from './data';
import { crm } from './store';
import s from './crm.module.css';

// ---------------------------------------------------------------- generic drawer form

type Values = Record<string, string>;
interface Option {
  value: string;
  label: string;
  description?: string;
}
interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'url' | 'number' | 'date' | 'time' | 'select' | 'textarea';
  options?: Option[] | ((v: Values) => Option[]);
  required?: boolean;
  full?: boolean;
  section?: string;
  placeholder?: string;
  hint?: string;
  min?: number;
  max?: number;
  /** Runs when this field changes: other values to set (e.g. a stage sets its probability). */
  effect?: (value: string, values: Values) => Values;
  hidden?: (v: Values) => boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(fields: FieldDef[], v: Values): Record<string, string> {
  const e: Record<string, string> = {};
  for (const f of fields) {
    if (f.hidden?.(v)) continue;
    const val = (v[f.name] ?? '').trim();
    if (f.required && !val) e[f.name] = `${f.label} is required.`;
    else if (val && f.type === 'email' && !EMAIL.test(val)) e[f.name] = 'Enter a valid email address.';
    else if (val && f.type === 'number') {
      const n = Number(val);
      if (!Number.isFinite(n)) e[f.name] = 'Enter a number.';
      else if (f.min !== undefined && n < f.min) e[f.name] = `Must be at least ${f.min}.`;
      else if (f.max !== undefined && n > f.max) e[f.name] = `Must be at most ${f.max}.`;
    } else if (val && f.type === 'url' && !/^https?:\/\/\S+\.\S+/.test(val)) e[f.name] = 'Enter a full web address starting with https://';
  }
  return e;
}

function FormDrawer({
  title,
  fields,
  initial,
  submitLabel,
  extraCheck,
  onSubmit,
  onClose
}: {
  title: string;
  fields: FieldDef[];
  initial: Values;
  submitLabel: string;
  extraCheck?: (v: Values) => Partial<Record<string, string>>;
  onSubmit: (v: Values) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (f: FieldDef, value: string) => setValues((prev) => ({ ...prev, [f.name]: value, ...(f.effect ? f.effect(value, prev) : {}) }));

  function submit() {
    const e = Object.fromEntries(Object.entries({ ...validate(fields, values), ...(extraCheck?.(values) ?? {}) }).filter((x): x is [string, string] => Boolean(x[1])));
    setErrors(e);
    if (Object.keys(e).length) return;
    onSubmit(values);
  }

  const shown = fields.filter((f) => !f.hidden?.(values));
  return (
    <Drawer
      title={title}
      ariaLabel={title}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <CommonButton variant="secondary" onClick={onClose}>Cancel</CommonButton>
          <CommonButton variant="primary" onClick={submit}>{submitLabel}</CommonButton>
        </>
      }
    >
      <form
        className={s.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {Object.keys(errors).length ? <div className={`${s.pill} ${s['t-danger']}`} role="alert" style={{ alignSelf: 'flex-start' }}>Fix the highlighted fields.</div> : null}
        <div className={s.formGrid}>
          {shown.map((f, i) => {
            const heading = f.section && f.section !== shown[i - 1]?.section ? f.section : '';
            const opts = typeof f.options === 'function' ? f.options(values) : f.options ?? [];
            const val = values[f.name] ?? '';
            const err = errors[f.name];
            return (
              <FieldBlock key={f.name} heading={heading}>
                <div className={`${s.field} ${f.full || f.type === 'textarea' ? s.full : ''}`} data-invalid={Boolean(err)}>
                  <label htmlFor={`f-${f.name}`}>
                    {f.label}
                    {f.required ? ' *' : ''}
                  </label>
                  {f.type === 'select' ? (
                    <Dropdown<string>
                      id={`f-${f.name}`}
                      value={val}
                      onChange={(v) => set(f, v)}
                      options={opts}
                      placeholder={f.placeholder ?? (f.required ? 'Choose…' : 'None')}
                      clearable={!f.required}
                      searchable={opts.length > 8}
                      fullWidth
                      ariaLabel={f.label}
                    />
                  ) : f.type === 'textarea' ? (
                    <textarea id={`f-${f.name}`} value={val} onChange={(e) => set(f, e.target.value)} placeholder={f.placeholder} maxLength={4000} />
                  ) : (
                    <input
                      id={`f-${f.name}`}
                      type={f.type ?? 'text'}
                      value={val}
                      onChange={(e) => set(f, e.target.value)}
                      placeholder={f.placeholder}
                      min={f.min}
                      max={f.max}
                      maxLength={f.type === 'number' ? undefined : 200}
                      inputMode={f.type === 'number' ? 'decimal' : undefined}
                    />
                  )}
                  {err ? <span className={s.fieldError}>{err}</span> : f.hint ? <span className={s.hint}>{f.hint}</span> : null}
                </div>
              </FieldBlock>
            );
          })}
        </div>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Drawer>
  );
}

function FieldBlock({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <>
      {heading ? <div className={`${s.formSection} ${s.full}`}>{heading}</div> : null}
      {children}
    </>
  );
}

const opt = (list: string[]): Option[] => list.map((x) => ({ value: x, label: x }));
const userOpts = (d: CrmData): Option[] => d.settings.users.map((u) => ({ value: u.id, label: u.name, description: u.title }));
const num = (v: string) => (v.trim() === '' ? 0 : Number(v));

// ---------------------------------------------------------------- leads

export function LeadForm({ data, lead, onClose, onSaved }: { data: CrmData; lead?: Lead | null; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const st = data.settings;
  const fields: FieldDef[] = [
    { section: 'Lead information', name: 'firstName', label: 'First name', required: true },
    { section: 'Lead information', name: 'lastName', label: 'Last name', required: true },
    { section: 'Lead information', name: 'company', label: 'Company', required: true },
    { section: 'Lead information', name: 'title', label: 'Title' },
    { section: 'Lead information', name: 'email', label: 'Email', type: 'email' },
    { section: 'Lead information', name: 'phone', label: 'Phone', type: 'tel' },
    { section: 'Lead information', name: 'website', label: 'Website', type: 'url', placeholder: 'https://' },
    { section: 'Lead information', name: 'ownerId', label: 'Lead owner', type: 'select', options: userOpts(data), required: true },
    { section: 'Qualification', name: 'source', label: 'Lead source', type: 'select', options: opt(st.leadSources), required: true },
    { section: 'Qualification', name: 'status', label: 'Lead status', type: 'select', options: opt(st.leadStatuses.filter((x) => x !== CONVERTED_STATUS || lead?.status === CONVERTED_STATUS)), required: true },
    { section: 'Qualification', name: 'rating', label: 'Rating', type: 'select', options: (['hot', 'warm', 'cold'] as LeadRating[]).map((r) => ({ value: r, label: RATING_LABEL[r] })), required: true },
    { section: 'Qualification', name: 'campaignId', label: 'Campaign', type: 'select', options: data.campaigns.map((c) => ({ value: c.id, label: c.name })) },
    { section: 'Company', name: 'industry', label: 'Industry', type: 'select', options: opt(st.industries) },
    { section: 'Company', name: 'annualRevenue', label: 'Annual revenue (₹)', type: 'number', min: 0 },
    { section: 'Company', name: 'employees', label: 'Employees', type: 'number', min: 0 },
    { section: 'Company', name: 'city', label: 'City' },
    { section: 'Company', name: 'state', label: 'State' },
    { section: 'Company', name: 'description', label: 'Description', type: 'textarea' }
  ];
  const initial: Values = {
    firstName: lead?.firstName ?? '',
    lastName: lead?.lastName ?? '',
    company: lead?.company ?? '',
    title: lead?.title ?? '',
    email: lead?.email ?? '',
    phone: lead?.phone ?? '',
    website: lead?.website ?? '',
    ownerId: lead?.ownerId ?? st.defaultLeadOwnerId,
    source: lead?.source ?? st.leadSources[0] ?? '',
    status: lead?.status ?? st.leadStatuses[0] ?? 'New',
    rating: lead?.rating ?? 'warm',
    campaignId: lead?.campaignId ?? '',
    industry: lead?.industry ?? '',
    annualRevenue: lead ? String(lead.annualRevenue || '') : '',
    employees: lead ? String(lead.employees || '') : '',
    city: lead?.city ?? '',
    state: lead?.state ?? '',
    description: lead?.description ?? ''
  };
  return (
    <FormDrawer
      title={lead ? `Edit lead — ${fullName(lead)}` : 'Create lead'}
      fields={fields}
      initial={initial}
      submitLabel={lead ? 'Save' : 'Create lead'}
      extraCheck={(v) => (!v.email.trim() && !v.phone.trim() ? { email: 'Add an email or a phone number.' } : {})}
      onClose={onClose}
      onSubmit={(v) => {
        const draft = {
          firstName: v.firstName.trim(),
          lastName: v.lastName.trim(),
          company: v.company.trim(),
          title: v.title.trim(),
          email: v.email.trim(),
          phone: v.phone.trim(),
          website: v.website.trim(),
          ownerId: v.ownerId,
          source: v.source,
          status: v.status,
          rating: v.rating as LeadRating,
          campaignId: v.campaignId || null,
          industry: v.industry,
          annualRevenue: num(v.annualRevenue),
          employees: num(v.employees),
          city: v.city.trim(),
          state: v.state.trim(),
          description: v.description.trim()
        };
        if (lead) {
          crm.update('leads', lead.id, draft);
          onSaved(lead.id, 'Lead updated');
        } else onSaved(crm.create('leads', { ...draft, converted: null }).id, 'Lead created');
      }}
    />
  );
}

/** Lead → account (new or existing) + contact + optional deal. */
export function ConvertLeadModal({ data, lead, onClose, onDone }: { data: CrmData; lead: Lead; onClose: () => void; onDone: (r: { accountId: string; contactId: string; dealId: string | null }) => void }) {
  const st = data.settings;
  const match = data.accounts.find((a) => a.name.trim().toLowerCase() === lead.company.trim().toLowerCase());
  const [mode, setMode] = useState<'new' | 'existing'>(match ? 'existing' : 'new');
  const [accountId, setAccountId] = useState(match?.id ?? '');
  const [accountName, setAccountName] = useState(lead.company);
  const [ownerId, setOwnerId] = useState(lead.ownerId);
  const [withDeal, setWithDeal] = useState(true);
  const openStages = st.dealStages.filter((x) => x.kind === 'open');
  const [dealName, setDealName] = useState(`${lead.company} — New deal`);
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState(openStages[0]?.name ?? '');
  const [closing, setClosing] = useState(addDays(todayIso(), 30));
  const [error, setError] = useState('');

  function convert() {
    if (mode === 'existing' && !accountId) return setError('Choose the account.');
    if (mode === 'new' && !accountName.trim()) return setError('Name the new account.');
    if (withDeal) {
      if (!dealName.trim()) return setError('Name the deal.');
      if (!(Number(amount) > 0)) return setError('Enter the deal amount.');
      if (!stage) return setError('Choose the deal stage.');
      if (!closing) return setError('Choose the expected closing date.');
    }
    const r = crm.convertLead(lead.id, {
      accountId: mode === 'existing' ? accountId : null,
      accountName,
      ownerId,
      deal: withDeal ? { name: dealName.trim(), amount: Number(amount), stage, closingDate: closing } : null
    });
    if (!r) return setError('This lead was already converted.');
    onDone(r);
  }

  return (
    <Modal
      title={`Convert lead — ${fullName(lead)}`}
      ariaLabel="Convert lead"
      onClose={onClose}
      size="wide"
      footer={
        <>
          <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={convert}>Convert</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.pill} ${s['t-danger']}`} role="alert" style={{ alignSelf: 'flex-start' }}>{error}</div> : null}
        <p className={s.muted}>
          A contact is created for {fullName(lead)}. The lead is marked {CONVERTED_STATUS} and its activities move to the new contact.
        </p>
        <div className={s.formSection}>Account</div>
        <div className={s.radioRow}>
          <label><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> Create a new account</label>
          <label><input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} disabled={!data.accounts.length} /> Add to an existing account</label>
        </div>
        <div className={s.formGrid}>
          {mode === 'new' ? (
            <div className={s.field}>
              <label htmlFor="cv-acc">Account name *</label>
              <input id="cv-acc" value={accountName} onChange={(e) => setAccountName(e.target.value)} maxLength={200} />
            </div>
          ) : (
            <div className={s.field}>
              <span>Account *</span>
              <Dropdown<string> value={accountId} onChange={(v) => setAccountId(v)} options={data.accounts.map((a) => ({ value: a.id, label: a.name, description: a.city }))} searchable fullWidth ariaLabel="Account" placeholder="Choose an account" />
              {match && accountId === match.id ? <span className={s.hint}>Matched on the lead&apos;s company name.</span> : null}
            </div>
          )}
          <div className={s.field}>
            <span>Record owner</span>
            <Dropdown<string> value={ownerId} onChange={(v) => v && setOwnerId(v)} options={userOpts(data)} fullWidth ariaLabel="Owner" />
          </div>
        </div>
        <div className={s.formSection}>Deal</div>
        <label className={s.radioRow}>
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={withDeal} onChange={(e) => setWithDeal(e.target.checked)} /> Create a deal for this account
          </span>
        </label>
        {withDeal ? (
          <div className={s.formGrid}>
            <div className={`${s.field} ${s.full}`}>
              <label htmlFor="cv-deal">Deal name *</label>
              <input id="cv-deal" value={dealName} onChange={(e) => setDealName(e.target.value)} maxLength={200} />
            </div>
            <div className={s.field}>
              <label htmlFor="cv-amt">Amount (₹) *</label>
              <input id="cv-amt" type="number" min={0} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className={s.field}>
              <span>Stage *</span>
              <Dropdown<string> value={stage} onChange={(v) => v && setStage(v)} options={openStages.map((x) => ({ value: x.name, label: `${x.name} (${x.probability}%)` }))} fullWidth ariaLabel="Stage" />
            </div>
            <div className={s.field}>
              <label htmlFor="cv-close">Expected closing date *</label>
              <input id="cv-close" type="date" value={closing} onChange={(e) => setClosing(e.target.value)} />
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- contacts

export function ContactForm({ data, contact, defaults, onClose, onSaved }: { data: CrmData; contact?: Contact | null; defaults?: { accountId?: string }; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const fields: FieldDef[] = [
    { section: 'Contact information', name: 'firstName', label: 'First name', required: true },
    { section: 'Contact information', name: 'lastName', label: 'Last name', required: true },
    { section: 'Contact information', name: 'accountId', label: 'Account', type: 'select', options: data.accounts.map((a) => ({ value: a.id, label: a.name, description: a.city })) },
    { section: 'Contact information', name: 'title', label: 'Designation' },
    { section: 'Contact information', name: 'department', label: 'Department' },
    { section: 'Contact information', name: 'ownerId', label: 'Contact owner', type: 'select', options: userOpts(data), required: true },
    { section: 'Reach', name: 'email', label: 'Email', type: 'email' },
    { section: 'Reach', name: 'phone', label: 'Phone', type: 'tel' },
    { section: 'Reach', name: 'mobile', label: 'Mobile', type: 'tel' },
    { section: 'Reach', name: 'city', label: 'City' },
    { section: 'Reach', name: 'source', label: 'Lead source', type: 'select', options: opt(data.settings.leadSources) },
    { section: 'Reach', name: 'description', label: 'Description', type: 'textarea' }
  ];
  const initial: Values = {
    firstName: contact?.firstName ?? '',
    lastName: contact?.lastName ?? '',
    accountId: contact?.accountId ?? defaults?.accountId ?? '',
    title: contact?.title ?? '',
    department: contact?.department ?? '',
    ownerId: contact?.ownerId ?? data.settings.defaultLeadOwnerId,
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    mobile: contact?.mobile ?? '',
    city: contact?.city ?? '',
    source: contact?.source ?? '',
    description: contact?.description ?? ''
  };
  return (
    <FormDrawer
      title={contact ? `Edit contact — ${fullName(contact)}` : 'Create contact'}
      fields={fields}
      initial={initial}
      submitLabel={contact ? 'Save' : 'Create contact'}
      extraCheck={(v) => (!v.email.trim() && !v.phone.trim() && !v.mobile.trim() ? { email: 'Add an email or a phone number.' } : {})}
      onClose={onClose}
      onSubmit={(v) => {
        const draft = {
          firstName: v.firstName.trim(),
          lastName: v.lastName.trim(),
          accountId: v.accountId || null,
          title: v.title.trim(),
          department: v.department.trim(),
          ownerId: v.ownerId,
          email: v.email.trim(),
          phone: v.phone.trim(),
          mobile: v.mobile.trim(),
          city: v.city.trim(),
          source: v.source,
          description: v.description.trim()
        };
        if (contact) {
          crm.update('contacts', contact.id, draft);
          onSaved(contact.id, 'Contact updated');
        } else onSaved(crm.create('contacts', draft).id, 'Contact created');
      }}
    />
  );
}

// ---------------------------------------------------------------- accounts

export function AccountForm({ data, account, onClose, onSaved }: { data: CrmData; account?: Account | null; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const st = data.settings;
  const fields: FieldDef[] = [
    { section: 'Account information', name: 'name', label: 'Account name', required: true, full: true },
    { section: 'Account information', name: 'industry', label: 'Industry', type: 'select', options: opt(st.industries) },
    { section: 'Account information', name: 'type', label: 'Account type', type: 'select', options: opt(st.accountTypes), required: true },
    { section: 'Account information', name: 'website', label: 'Website', type: 'url', placeholder: 'https://' },
    { section: 'Account information', name: 'phone', label: 'Phone', type: 'tel' },
    { section: 'Account information', name: 'annualRevenue', label: 'Annual revenue (₹)', type: 'number', min: 0 },
    { section: 'Account information', name: 'employees', label: 'Employees', type: 'number', min: 0 },
    { section: 'Account information', name: 'ownerId', label: 'Account owner', type: 'select', options: userOpts(data), required: true },
    { section: 'Address', name: 'street', label: 'Street', full: true },
    { section: 'Address', name: 'city', label: 'City' },
    { section: 'Address', name: 'state', label: 'State' },
    { section: 'Address', name: 'country', label: 'Country' },
    { section: 'Address', name: 'description', label: 'Description', type: 'textarea' }
  ];
  const initial: Values = {
    name: account?.name ?? '',
    industry: account?.industry ?? '',
    type: account?.type ?? st.accountTypes[0] ?? 'Prospect',
    website: account?.website ?? '',
    phone: account?.phone ?? '',
    annualRevenue: account ? String(account.annualRevenue || '') : '',
    employees: account ? String(account.employees || '') : '',
    ownerId: account?.ownerId ?? st.defaultLeadOwnerId,
    street: account?.street ?? '',
    city: account?.city ?? '',
    state: account?.state ?? '',
    country: account?.country ?? 'India',
    description: account?.description ?? ''
  };
  return (
    <FormDrawer
      title={account ? `Edit account — ${account.name}` : 'Create account'}
      fields={fields}
      initial={initial}
      submitLabel={account ? 'Save' : 'Create account'}
      extraCheck={(v) => {
        const dup = data.accounts.find((a) => a.id !== account?.id && a.name.trim().toLowerCase() === v.name.trim().toLowerCase());
        return dup ? { name: 'An account with this name already exists.' } : {};
      }}
      onClose={onClose}
      onSubmit={(v) => {
        const draft = {
          name: v.name.trim(),
          industry: v.industry,
          type: v.type,
          website: v.website.trim(),
          phone: v.phone.trim(),
          annualRevenue: num(v.annualRevenue),
          employees: num(v.employees),
          ownerId: v.ownerId,
          street: v.street.trim(),
          city: v.city.trim(),
          state: v.state.trim(),
          country: v.country.trim(),
          description: v.description.trim()
        };
        if (account) {
          crm.update('accounts', account.id, draft);
          onSaved(account.id, 'Account updated');
        } else onSaved(crm.create('accounts', draft).id, 'Account created');
      }}
    />
  );
}

// ---------------------------------------------------------------- deals

export function DealForm({ data, deal, defaults, onClose, onSaved }: { data: CrmData; deal?: Deal | null; defaults?: { accountId?: string; contactId?: string; stage?: string }; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const st = data.settings;
  const fields: FieldDef[] = [
    { section: 'Deal information', name: 'name', label: 'Deal name', required: true, full: true },
    { section: 'Deal information', name: 'accountId', label: 'Account', type: 'select', options: data.accounts.map((a) => ({ value: a.id, label: a.name })), required: true, effect: () => ({ contactId: '' }) },
    {
      section: 'Deal information',
      name: 'contactId',
      label: 'Contact',
      type: 'select',
      options: (v) => data.contacts.filter((c) => !v.accountId || c.accountId === v.accountId).map((c) => ({ value: c.id, label: fullName(c), description: c.title }))
    },
    { section: 'Deal information', name: 'amount', label: 'Amount (₹)', type: 'number', min: 0, required: true },
    { section: 'Deal information', name: 'closingDate', label: 'Expected closing date', type: 'date', required: true },
    {
      section: 'Deal information',
      name: 'stage',
      label: 'Stage',
      type: 'select',
      options: st.dealStages.map((x) => ({ value: x.name, label: `${x.name} (${x.probability}%)` })),
      required: true,
      effect: (value) => ({ probability: String(stageOf(st, value).probability) })
    },
    { section: 'Deal information', name: 'probability', label: 'Probability (%)', type: 'number', min: 0, max: 100, required: true, hint: 'Follows the stage; change it if this deal is different.' },
    { section: 'Deal information', name: 'ownerId', label: 'Deal owner', type: 'select', options: userOpts(data), required: true },
    { section: 'More', name: 'type', label: 'Type', type: 'select', options: opt(st.dealTypes) },
    { section: 'More', name: 'source', label: 'Lead source', type: 'select', options: opt(st.leadSources) },
    { section: 'More', name: 'campaignId', label: 'Campaign', type: 'select', options: data.campaigns.map((c) => ({ value: c.id, label: c.name })) },
    { section: 'More', name: 'description', label: 'Description', type: 'textarea' }
  ];
  const firstStage = defaults?.stage ?? st.dealStages.find((x) => x.kind === 'open')?.name ?? st.dealStages[0]?.name ?? '';
  const initial: Values = {
    name: deal?.name ?? '',
    accountId: deal?.accountId ?? defaults?.accountId ?? '',
    contactId: deal?.contactId ?? defaults?.contactId ?? '',
    amount: deal ? String(deal.amount) : '',
    closingDate: deal?.closingDate ?? addDays(todayIso(), 30),
    stage: deal?.stage ?? firstStage,
    probability: String(deal?.probability ?? stageOf(st, firstStage).probability),
    ownerId: deal?.ownerId ?? st.defaultLeadOwnerId,
    type: deal?.type ?? st.dealTypes[0] ?? '',
    source: deal?.source ?? '',
    campaignId: deal?.campaignId ?? '',
    description: deal?.description ?? ''
  };
  return (
    <FormDrawer
      title={deal ? `Edit deal — ${deal.name}` : 'Create deal'}
      fields={fields}
      initial={initial}
      submitLabel={deal ? 'Save' : 'Create deal'}
      onClose={onClose}
      onSubmit={(v) => {
        const kind = stageOf(st, v.stage).kind;
        const draft = {
          name: v.name.trim(),
          accountId: v.accountId || null,
          contactId: v.contactId || null,
          amount: num(v.amount),
          closingDate: v.closingDate,
          stage: v.stage,
          probability: num(v.probability),
          ownerId: v.ownerId,
          type: v.type,
          source: v.source,
          campaignId: v.campaignId || null,
          description: v.description.trim(),
          closedAt: kind === 'open' ? null : deal?.closedAt ?? new Date().toISOString()
        };
        if (deal) {
          crm.update('deals', deal.id, draft);
          onSaved(deal.id, 'Deal updated');
        } else onSaved(crm.create('deals', draft).id, 'Deal created');
      }}
    />
  );
}

// ---------------------------------------------------------------- activities

export function relatedOptions(data: CrmData, type: RelatedType | ''): Option[] {
  switch (type) {
    case 'lead':
      return data.leads.filter((l) => !l.converted).map((l) => ({ value: l.id, label: fullName(l), description: l.company }));
    case 'contact':
      return data.contacts.map((c) => ({ value: c.id, label: fullName(c), description: data.accounts.find((a) => a.id === c.accountId)?.name }));
    case 'account':
      return data.accounts.map((a) => ({ value: a.id, label: a.name }));
    case 'deal':
      return data.deals.map((d) => ({ value: d.id, label: d.name, description: data.accounts.find((a) => a.id === d.accountId)?.name }));
    default:
      return [];
  }
}

export function ActivityForm({ data, activity, defaults, onClose, onSaved }: { data: CrmData; activity?: Activity | null; defaults?: { type?: ActivityType; related?: { type: RelatedType; id: string } }; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const fields: FieldDef[] = [
    { name: 'type', label: 'Activity type', type: 'select', options: (['task', 'call', 'meeting'] as ActivityType[]).map((t) => ({ value: t, label: ACTIVITY_TYPE_LABEL[t] })), required: true },
    { name: 'subject', label: 'Subject', required: true },
    { name: 'dueDate', label: 'Due date', type: 'date', required: true },
    { name: 'dueTime', label: 'Time', type: 'time', hidden: (v) => v.type === 'task' },
    { name: 'durationMinutes', label: 'Duration (minutes)', type: 'number', min: 0, max: 600, hidden: (v) => v.type === 'task' },
    { name: 'location', label: 'Location / meeting link', hidden: (v) => v.type !== 'meeting' },
    { name: 'ownerId', label: 'Assigned to', type: 'select', options: userOpts(data), required: true },
    { name: 'priority', label: 'Priority', type: 'select', options: (['low', 'normal', 'high'] as ActivityPriority[]).map((p) => ({ value: p, label: PRIORITY_LABEL[p] })), required: true },
    { name: 'relatedType', label: 'Related to', type: 'select', options: (['lead', 'contact', 'account', 'deal'] as RelatedType[]).map((t) => ({ value: t, label: RELATED_LABEL[t] })), effect: () => ({ relatedId: '' }) },
    { name: 'relatedId', label: 'Record', type: 'select', options: (v) => relatedOptions(data, v.relatedType as RelatedType | ''), hidden: (v) => !v.relatedType },
    { name: 'status', label: 'Status', type: 'select', options: [{ value: 'open', label: 'Open' }, { value: 'completed', label: 'Completed' }], required: true },
    { name: 'description', label: 'Notes', type: 'textarea' }
  ];
  const initial: Values = {
    type: activity?.type ?? defaults?.type ?? 'task',
    subject: activity?.subject ?? '',
    dueDate: activity?.dueDate ?? todayIso(),
    dueTime: activity?.dueTime ?? '',
    durationMinutes: activity ? String(activity.durationMinutes || '') : '30',
    location: activity?.location ?? '',
    ownerId: activity?.ownerId ?? data.settings.defaultLeadOwnerId,
    priority: activity?.priority ?? 'normal',
    relatedType: activity?.related?.type ?? defaults?.related?.type ?? '',
    relatedId: activity?.related?.id ?? defaults?.related?.id ?? '',
    status: activity?.status ?? 'open',
    description: activity?.description ?? ''
  };
  return (
    <FormDrawer
      title={activity ? `Edit ${ACTIVITY_TYPE_LABEL[activity.type].toLowerCase()}` : 'New activity'}
      fields={fields}
      initial={initial}
      submitLabel={activity ? 'Save' : 'Create'}
      extraCheck={(v) => (v.relatedType && !v.relatedId ? { relatedId: 'Choose the record, or clear "Related to".' } : {})}
      onClose={onClose}
      onSubmit={(v) => {
        const type = v.type as ActivityType;
        const draft = {
          type,
          subject: v.subject.trim(),
          dueDate: v.dueDate,
          dueTime: type === 'task' ? '' : v.dueTime,
          durationMinutes: type === 'task' ? 0 : num(v.durationMinutes),
          location: type === 'meeting' ? v.location.trim() : '',
          ownerId: v.ownerId,
          priority: v.priority as ActivityPriority,
          related: v.relatedType && v.relatedId ? { type: v.relatedType as RelatedType, id: v.relatedId } : null,
          status: v.status as 'open' | 'completed',
          completedAt: v.status === 'completed' ? activity?.completedAt ?? new Date().toISOString() : null,
          description: v.description.trim()
        };
        if (activity) {
          crm.update('activities', activity.id, draft);
          onSaved(activity.id, 'Activity updated');
        } else onSaved(crm.create('activities', draft).id, `${ACTIVITY_TYPE_LABEL[type]} created`);
      }}
    />
  );
}

// ---------------------------------------------------------------- campaigns

export function CampaignForm({ data, campaign, onClose, onSaved }: { data: CrmData; campaign?: Campaign | null; onClose: () => void; onSaved: (id: string, message: string) => void }) {
  const st = data.settings;
  const fields: FieldDef[] = [
    { section: 'Campaign information', name: 'name', label: 'Campaign name', required: true, full: true },
    { section: 'Campaign information', name: 'type', label: 'Type', type: 'select', options: opt(st.campaignTypes), required: true },
    { section: 'Campaign information', name: 'status', label: 'Status', type: 'select', options: opt(st.campaignStatuses), required: true },
    { section: 'Campaign information', name: 'startDate', label: 'Start date', type: 'date', required: true },
    { section: 'Campaign information', name: 'endDate', label: 'End date', type: 'date', required: true },
    { section: 'Campaign information', name: 'ownerId', label: 'Campaign owner', type: 'select', options: userOpts(data), required: true },
    { section: 'Campaign information', name: 'targetAudience', label: 'Target audience', full: true },
    { section: 'Budget & goals', name: 'budget', label: 'Budgeted cost (₹)', type: 'number', min: 0, required: true },
    { section: 'Budget & goals', name: 'actualCost', label: 'Actual cost (₹)', type: 'number', min: 0 },
    { section: 'Budget & goals', name: 'expectedRevenue', label: 'Expected revenue (₹)', type: 'number', min: 0 },
    { section: 'Budget & goals', name: 'expectedResponse', label: 'Expected response (%)', type: 'number', min: 0, max: 100 },
    { section: 'Budget & goals', name: 'description', label: 'Description', type: 'textarea' }
  ];
  const today = todayIso();
  const initial: Values = {
    name: campaign?.name ?? '',
    type: campaign?.type ?? st.campaignTypes[0] ?? '',
    status: campaign?.status ?? st.campaignStatuses[0] ?? 'Planning',
    startDate: campaign?.startDate ?? today,
    endDate: campaign?.endDate ?? addDays(today, 30),
    ownerId: campaign?.ownerId ?? st.defaultLeadOwnerId,
    targetAudience: campaign?.targetAudience ?? '',
    budget: campaign ? String(campaign.budget) : '',
    actualCost: campaign ? String(campaign.actualCost || '') : '',
    expectedRevenue: campaign ? String(campaign.expectedRevenue || '') : '',
    expectedResponse: campaign ? String(campaign.expectedResponse || '') : '',
    description: campaign?.description ?? ''
  };
  return (
    <FormDrawer
      title={campaign ? `Edit campaign — ${campaign.name}` : 'Create campaign'}
      fields={fields}
      initial={initial}
      submitLabel={campaign ? 'Save' : 'Create campaign'}
      extraCheck={(v) => (v.startDate && v.endDate && v.endDate < v.startDate ? { endDate: 'The end date is before the start date.' } : {})}
      onClose={onClose}
      onSubmit={(v) => {
        const draft = {
          name: v.name.trim(),
          type: v.type,
          status: v.status,
          startDate: v.startDate,
          endDate: v.endDate,
          ownerId: v.ownerId,
          targetAudience: v.targetAudience.trim(),
          budget: num(v.budget),
          actualCost: num(v.actualCost),
          expectedRevenue: num(v.expectedRevenue),
          expectedResponse: num(v.expectedResponse),
          description: v.description.trim()
        };
        if (campaign) {
          crm.update('campaigns', campaign.id, draft);
          onSaved(campaign.id, 'Campaign updated');
        } else onSaved(crm.create('campaigns', draft).id, 'Campaign created');
      }}
    />
  );
}
