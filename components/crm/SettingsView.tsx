'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import { CONVERTED_STATUS, type CrmData, type CrmSettings, type DealStage, type StageKind } from './data';
import { crm, STORAGE_KEYS } from './store';
import { CrmShell, Owner, PageHead } from './ui';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function SettingsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Settings">{(data) => <SettingsBody data={data} />}</CrmShell>;
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle}>{title}</h2>
          {sub ? <p className={s.cardSub}>{sub}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function SettingsBody({ data }: { data: CrmData }) {
  const st = data.settings;
  const usage = {
    leadSources: (v: string) => data.leads.filter((l) => l.source === v).length + data.contacts.filter((c) => c.source === v).length + data.deals.filter((d) => d.source === v).length,
    leadStatuses: (v: string) => data.leads.filter((l) => l.status === v).length,
    industries: (v: string) => data.leads.filter((l) => l.industry === v).length + data.accounts.filter((a) => a.industry === v).length,
    campaignTypes: (v: string) => data.campaigns.filter((c) => c.type === v).length
  };
  return (
    <>
      <PageHead title="Settings" sub="Preferences and picklists for this CRM workspace. Saved in this browser only." />
      <General key={`${st.companyName}|${st.currencySymbol}|${st.fiscalYearStartMonth}|${st.defaultLeadOwnerId}`} settings={st} />
      <Section title="Deal stages" sub="The pipeline columns, in order. Probability sets each deal's expected revenue.">
        <StageEditor key={JSON.stringify(st.dealStages)} data={data} />
      </Section>
      <div className={s.grid2}>
        <Section title="Lead sources" sub="Where leads come from.">
          <OptionList list="leadSources" values={st.leadSources} usage={usage.leadSources} />
        </Section>
        <Section title="Lead statuses" sub={`“${CONVERTED_STATUS}” is set by lead conversion and can't be removed.`}>
          <OptionList list="leadStatuses" values={st.leadStatuses} usage={usage.leadStatuses} locked={[CONVERTED_STATUS]} />
        </Section>
        <Section title="Industries">
          <OptionList list="industries" values={st.industries} usage={usage.industries} />
        </Section>
        <Section title="Campaign types">
          <OptionList list="campaignTypes" values={st.campaignTypes} usage={usage.campaignTypes} />
        </Section>
      </div>
      <Section title="Sales team" sub="The demo users records can be assigned to.">
        <ul className={s.miniList}>
          {st.users.map((u) => (
            <li key={u.id}>
              <Owner users={st.users} id={u.id} />
              <span className={s.muted}>{u.title}</span>
            </li>
          ))}
        </ul>
      </Section>
      <DataSection />
    </>
  );
}

function General({ settings }: { settings: CrmSettings }) {
  const toast = useToast();
  const [company, setCompany] = useState(settings.companyName);
  const [currency, setCurrency] = useState(settings.currencySymbol);
  const [fy, setFy] = useState(String(settings.fiscalYearStartMonth));
  const [owner, setOwner] = useState(settings.defaultLeadOwnerId);
  const [error, setError] = useState('');
  const dirty = company !== settings.companyName || currency !== settings.currencySymbol || fy !== String(settings.fiscalYearStartMonth) || owner !== settings.defaultLeadOwnerId;

  return (
    <Section title="General" sub="Shown on the dashboard and used for new records and reports.">
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (!company.trim()) return setError('Enter the company name.');
          if (!currency.trim()) return setError('Enter a currency symbol.');
          setError('');
          crm.saveSettings({ companyName: company.trim(), currencySymbol: currency.trim(), fiscalYearStartMonth: Number(fy), defaultLeadOwnerId: owner });
          toast.success('Settings saved');
        }}
      >
        {error ? <span className={s.fieldError} role="alert">{error}</span> : null}
        <div className={s.formGrid}>
          <div className={s.field}>
            <label htmlFor="set-company">Company name</label>
            <input id="set-company" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={120} />
          </div>
          <div className={s.field}>
            <label htmlFor="set-currency">Currency symbol</label>
            <input id="set-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={4} />
          </div>
          <div className={s.field}>
            <span>Financial year starts in</span>
            <Dropdown<string> value={fy} onChange={(v) => v && setFy(v)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} clearable={false} fullWidth ariaLabel="Financial year start" />
          </div>
          <div className={s.field}>
            <span>Default owner for new records</span>
            <Dropdown<string> value={owner} onChange={(v) => v && setOwner(v)} options={settings.users.map((u) => ({ value: u.id, label: u.name }))} clearable={false} fullWidth ariaLabel="Default owner" />
          </div>
        </div>
        <div className={s.actions}>
          <CommonButton type="submit" variant="primary" disabled={!dirty}>Save</CommonButton>
          {dirty ? (
            <CommonButton variant="ghost" onClick={() => { setCompany(settings.companyName); setCurrency(settings.currencySymbol); setFy(String(settings.fiscalYearStartMonth)); setOwner(settings.defaultLeadOwnerId); setError(''); }}>
              Discard
            </CommonButton>
          ) : null}
        </div>
      </form>
    </Section>
  );
}

type Row = DealStage & { from: string | null };

function StageEditor({ data }: { data: CrmData }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[]>(() => data.settings.dealStages.map((x) => ({ ...x, from: x.name })));
  const [error, setError] = useState('');
  const inUse = (name: string | null) => (name ? data.deals.filter((d) => d.stage === name).length : 0);
  const dirty = JSON.stringify(rows.map(({ name, probability, kind }) => ({ name, probability, kind }))) !== JSON.stringify(data.settings.dealStages);
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const swap = (i: number, j: number) => setRows((r) => { const n = [...r]; [n[i], n[j]] = [n[j], n[i]]; return n; });

  async function save() {
    const names = rows.map((r) => r.name.trim());
    if (names.some((n) => !n)) return setError('Every stage needs a name.');
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) return setError('Stage names must be different.');
    if (rows.some((r) => !(r.probability >= 0 && r.probability <= 100))) return setError('Probability must be between 0 and 100.');
    if (!rows.some((r) => r.kind === 'open')) return setError('Keep at least one open stage.');
    if (!rows.some((r) => r.kind === 'won') || !rows.some((r) => r.kind === 'lost')) return setError('Keep one “won” stage and one “lost” stage.');
    setError('');
    const kept = new Set(rows.map((r) => r.from).filter(Boolean));
    const removed = data.settings.dealStages.filter((x) => !kept.has(x.name));
    if (removed.length && !(await confirm({ title: 'Remove stages', message: `Remove ${removed.map((x) => `“${x.name}”`).join(', ')}? No deal uses ${removed.length === 1 ? 'it' : 'them'}.`, confirmLabel: 'Save', danger: true }))) return;
    for (const r of rows) if (r.from && r.from !== r.name.trim()) crm.renameOption('dealStage', r.from, r.name.trim());
    crm.saveSettings({ dealStages: rows.map((r) => ({ name: r.name.trim(), probability: Math.round(r.probability), kind: r.kind })) });
    toast.success('Deal stages saved. Existing deals keep their own probability until their stage changes.');
  }

  return (
    <div className={s.form}>
      {error ? <span className={s.fieldError} role="alert">{error}</span> : null}
      <ul className={s.optionList}>
        {rows.map((r, i) => {
          const used = inUse(r.from);
          return (
            <li key={`${r.from ?? 'new'}-${i}`} className={s.optionItem} style={{ flexWrap: 'wrap' }}>
              <span className={s.muted} style={{ width: 18 }}>{i + 1}</span>
              <input aria-label="Stage name" value={r.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={40} style={{ flex: '1 1 160px' }} />
              <input aria-label="Probability %" type="number" min={0} max={100} value={r.probability} onChange={(e) => set(i, { probability: Number(e.target.value) })} style={{ width: 70 }} />
              <span className={s.muted}>%</span>
              <Dropdown<StageKind>
                value={r.kind}
                onChange={(v) => v && set(i, { kind: v })}
                options={[{ value: 'open', label: 'Open' }, { value: 'won', label: 'Closed – won' }, { value: 'lost', label: 'Closed – lost' }]}
                clearable={false}
                size="sm"
                ariaLabel="Stage type"
              />
              <span className={s.muted} style={{ minWidth: 60 }}>{used} deal{used === 1 ? '' : 's'}</span>
              <button type="button" className={s.iconBtn} disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={`Move ${r.name} up`}><ArrowUp size={14} /></button>
              <button type="button" className={s.iconBtn} disabled={i === rows.length - 1} onClick={() => swap(i, i + 1)} aria-label={`Move ${r.name} down`}><ArrowDown size={14} /></button>
              <button
                type="button"
                className={`${s.iconBtn} ${s.iconDanger}`}
                disabled={used > 0}
                title={used ? 'Move its deals to another stage first' : 'Remove'}
                onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
                aria-label={`Remove ${r.name}`}
              >
                <Trash2 size={14} />
              </button>
            </li>
          );
        })}
      </ul>
      <div className={s.actions}>
        <CommonButton variant="secondary" size="sm" leadingIcon={<Plus size={13} />} onClick={() => setRows((r) => { const at = Math.max(0, r.findIndex((x) => x.kind !== 'open')); const n = [...r]; n.splice(at === -1 ? r.length : at, 0, { name: 'New stage', probability: 50, kind: 'open', from: null }); return n; })}>
          Add stage
        </CommonButton>
        <CommonButton variant="primary" size="sm" disabled={!dirty} onClick={() => void save()}>Save stages</CommonButton>
        {dirty ? <CommonButton variant="ghost" size="sm" onClick={() => { setRows(data.settings.dealStages.map((x) => ({ ...x, from: x.name }))); setError(''); }}>Discard</CommonButton> : null}
      </div>
    </div>
  );
}

type ListKey = 'leadSources' | 'leadStatuses' | 'industries' | 'campaignTypes';

/** A picklist: rename (records follow), reorder, add, remove when unused. */
function OptionList({ list, values, usage, locked = [] }: { list: ListKey; values: string[]; usage: (v: string) => number; locked?: string[] }) {
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ i: number; text: string } | null>(null);
  const [error, setError] = useState('');
  const exists = (v: string, except = -1) => values.some((x, j) => j !== except && x.toLowerCase() === v.toLowerCase());

  const commitRename = () => {
    if (!editing) return;
    const from = values[editing.i];
    const to = editing.text.trim();
    setEditing(null);
    if (!to || to === from) return;
    if (exists(to, editing.i)) return setError(`“${to}” is already in the list.`);
    setError('');
    crm.renameOption(list, from, to);
    const n = usage(from);
    toast.success(n ? `Renamed; ${n} record${n === 1 ? '' : 's'} updated` : 'Renamed');
  };
  const move = (i: number, j: number) => {
    const n = [...values];
    [n[i], n[j]] = [n[j], n[i]];
    crm.saveSettings({ [list]: n });
  };

  return (
    <div>
      {error ? <span className={s.fieldError} role="alert">{error}</span> : null}
      <ul className={s.optionList}>
        {values.map((v, i) => {
          const used = usage(v);
          const isLocked = locked.includes(v);
          return (
            <li key={v} className={s.optionItem}>
              {editing?.i === i ? (
                <input
                  autoFocus
                  aria-label={`Rename ${v}`}
                  value={editing.text}
                  maxLength={40}
                  style={{ flex: 1 }}
                  onChange={(e) => setEditing({ i, text: e.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
              ) : (
                <button type="button" className={s.linkBtn} style={{ flex: 1, textAlign: 'left', color: 'var(--mx-slate-800)', fontSize: 13, fontWeight: 500 }} disabled={isLocked} onClick={() => setEditing({ i, text: v })} title={isLocked ? undefined : 'Click to rename'}>
                  {v}
                </button>
              )}
              <span className={s.muted}>{used}</span>
              <button type="button" className={s.iconBtn} disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move ${v} up`}><ArrowUp size={14} /></button>
              <button type="button" className={s.iconBtn} disabled={i === values.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move ${v} down`}><ArrowDown size={14} /></button>
              <button
                type="button"
                className={`${s.iconBtn} ${s.iconDanger}`}
                disabled={used > 0 || isLocked || values.length <= 1}
                title={isLocked ? 'Required' : used ? `Used by ${used} record${used === 1 ? '' : 's'}; rename it instead` : 'Remove'}
                onClick={() => {
                  crm.saveSettings({ [list]: values.filter((x) => x !== v) });
                  toast.success(`Removed “${v}”`);
                }}
                aria-label={`Remove ${v}`}
              >
                <Trash2 size={14} />
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className={s.inlineAdd}
        onSubmit={(e) => {
          e.preventDefault();
          const v = draft.trim();
          if (!v) return;
          if (exists(v)) return setError(`“${v}” is already in the list.`);
          setError('');
          crm.saveSettings({ [list]: [...values, v] });
          setDraft('');
          toast.success(`Added “${v}”`);
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a value" aria-label="New value" maxLength={40} />
        <CommonButton type="submit" variant="secondary" size="sm" leadingIcon={<Plus size={13} />} disabled={!draft.trim()}>Add</CommonButton>
      </form>
    </div>
  );
}

function DataSection() {
  const confirm = useConfirm();
  const toast = useToast();
  const summary = crm.storageSummary();
  return (
    <Section title="Demo data" sub="Every CRM record lives in this browser's localStorage, one key per record type. Nothing is sent to the server.">
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th>Storage key</th><th>Records</th></tr></thead>
          <tbody>
            {summary.map((r) => (
              <tr key={r.key} style={{ cursor: 'default' }}>
                <td><code>{r.key}</code></td>
                <td className={s.num}>{r.key === STORAGE_KEYS.settings ? '—' : r.records}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.actions} style={{ marginTop: 12 }}>
        <CommonButton
          variant="destructive"
          leadingIcon={<RotateCcw size={14} />}
          onClick={async () => {
            if (!(await confirm({ title: 'Reset demo data', message: 'Replace every CRM record and setting in this browser with fresh sample data? Your changes are lost.', confirmLabel: 'Reset', danger: true }))) return;
            crm.resetAll();
            toast.success('Demo data reset');
          }}
        >
          Reset demo data
        </CommonButton>
      </div>
    </Section>
  );
}
