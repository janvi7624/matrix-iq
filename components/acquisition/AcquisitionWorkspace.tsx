'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CommonHeaderAction } from '../ui/CommonHeader';
import { Activity, Building2, FlaskConical, Info, Lock, Plus, Search, Target, Upload, Users } from 'lucide-react';
import AppShell from '../AppShell';
import { AiSection } from '../ai/AiUi';
import StatTile from '../ui/StatTile';
import CommonButton from '../ui/CommonButton';
import EmptyState from '../ui/EmptyState';
import Input from '../ui/Input';
import Select from '../ui/Select';
import Textarea from '../ui/Textarea';
import Modal from '../ui/Modal';
import { SkeletonRows } from '../ui/Skeleton';
import { useToast } from '../ui/ToastProvider';
import { COMPANY_SIZES } from '@/lib/acquisition/prospectInput';
import { inrCost } from './ProspectDetail';
import styles from './acquisition.module.css';

interface Summary {
  total: number;
  sample: number;
  byStatus: Record<string, number>;
  researched: number;
  scored: number;
  qualified: number;
  matched: number;
  pitchesPending: number;
  approved: number;
  converted: number;
  aiCostUsdMonth: number;
  aiRunsMonth: number;
}
interface ActivityRow { at: string; by: string; action: string; remarks: string; entity_id: string; company_name: string }
interface Prospect {
  id: string;
  company_name: string;
  website_domain: string;
  industry: string;
  city: string;
  country: string;
  company_size: string;
  is_sample: boolean;
  source?: string;
  status: string;
  score_value: number | null;
  score_band: string | null;
  created_at: string;
}
interface Permissions { view: boolean; edit: boolean; run_ai: boolean; review: boolean; approve: boolean; convert: boolean; clientMaster?: boolean }

export const STATUS_LABEL: Record<string, string> = {
  new: 'New',
  researched: 'Researched',
  qualified: 'Qualified',
  disqualified: 'Disqualified',
  matched: 'Matched',
  pitch_approved: 'Pitch approved',
  converted: 'Converted'
};
const PIPELINE = ['new', 'researched', 'qualified', 'matched', 'pitch_approved', 'converted'];

export function StatusChip({ status }: { status: string }) {
  return <span className={`${styles.chip} ${styles[`chip_${status}`] || ''}`}>{STATUS_LABEL[status] || status}</span>;
}
export function ClientChip() {
  return (
    <span className={`${styles.chip} ${styles.chip_client}`} title="Existing client, added from Client Master">
      <Users size={11} /> EXISTING CLIENT
    </span>
  );
}
export function SampleChip() {
  return (
    <span className={`${styles.chip} ${styles.chip_sample}`} title="Fictional demonstration company — not a real organisation">
      <FlaskConical size={11} /> SAMPLE
    </span>
  );
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { data, status: res.status });
  return data as T;
}

const EMPTY_FORM = { companyName: '', website: '', industry: '', city: '', country: 'India', companySize: '', notes: '' };

export default function AcquisitionWorkspace() {
  const router = useRouter();
  const toast = useToast();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [inrRate, setInrRate] = useState<number | undefined>(undefined);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [perms, setPerms] = useState<Permissions | null>(null);
  const [prospects, setProspects] = useState<Prospect[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [sample, setSample] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showClients, setShowClients] = useState(false);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const d = await api<{ summary: Summary; activity: ActivityRow[]; permissions: Permissions; usdToInrRate?: number }>('/api/acquisition/summary');
      setSummary(d.summary);
      setInrRate(d.usdToInrRate);
      setActivity(d.activity);
      setPerms(d.permissions);
    } catch (e) {
      if ((e as { status?: number }).status === 403) setDenied(true);
      else setError((e as Error).message);
    }
  }, []);

  const loadList = useCallback(async () => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (status) params.set('status', status);
    if (sample) params.set('sample', sample);
    try {
      const d = await api<{ prospects: Prospect[] }>(`/api/acquisition/prospects?${params}`);
      setProspects(d.prospects);
    } catch (e) {
      if ((e as { status?: number }).status === 403) setDenied(true);
      else setError((e as Error).message);
    }
  }, [q, status, sample]);

  useEffect(() => {
    const t = setTimeout(() => { void loadSummary(); }, 0);
    return () => clearTimeout(t);
  }, [loadSummary]);
  useEffect(() => {
    const t = setTimeout(() => { void loadList(); }, 250);
    return () => clearTimeout(t);
  }, [loadList]);

  const refresh = () => { void loadSummary(); void loadList(); };

  const addSamples = async () => {
    setBusy(true);
    try {
      const d = await api<{ created: number }>('/api/acquisition/prospects/sample', { method: 'POST' });
      toast.success(d.created ? `Added ${d.created} fictional sample companies.` : 'Sample companies are already present.');
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const tiles = useMemo(() => {
    if (!summary) return [];
    return [
      { label: 'Prospects', value: summary.total, tone: 'brand' as const },
      { label: 'Researched', value: summary.researched, tone: 'info' as const },
      { label: 'Qualified', value: summary.qualified, tone: 'success' as const },
      { label: 'Matched (reviewed)', value: summary.matched, tone: 'accent' as const },
      { label: 'Awaiting approval', value: summary.pitchesPending, tone: 'warning' as const },
      { label: 'Pitch approved', value: summary.approved, tone: 'success' as const },
      { label: 'Converted to CRM', value: summary.converted, tone: 'default' as const }
    ];
  }, [summary]);

  const headerActions: CommonHeaderAction[] = perms?.edit
    ? [
        ...(perms.clientMaster ? [{ key: 'clients', label: 'From Client Master', icon: <Users size={16} />, onClick: () => setShowClients(true) }] : []),
        { key: 'import', label: 'Import CSV', icon: <Upload size={16} />, onClick: () => setShowImport(true) },
        { key: 'new', label: 'New prospect', icon: <Plus size={16} />, onClick: () => setShowNew(true), variant: 'primary' as const }
      ]
    : [];

  if (denied) {
    return (
      <AppShell title="AI Client Acquisition" subtitle="Find, qualify and pitch the right companies — every AI step reviewed by a person.">
        <EmptyState icon={Lock} title="No access" message="Your role does not include AI Client Acquisition. Ask an administrator if you need it." />
      </AppShell>
    );
  }

  return (
    <AppShell title="AI Client Acquisition" subtitle="Find, qualify and pitch the right companies — every AI step reviewed by a person." headerActions={headerActions}>
      <div className={styles.stack}>
        <div className={styles.banner}>
          <Info size={16} style={{ flex: 'none', marginTop: 2 }} />
          <span>
            Internal workspace. <strong>Nothing is sent from here</strong> — approved pitches are copied and sent by a salesperson. Company-level
            data only (no personal contact data). AI results show their provider, cost and the exact evidence they rely on; claims without evidence
            are discarded.
          </span>
        </div>
        {error && <div className={styles.error}>{error}</div>}

        <div className={styles.tiles}>
          {summary ? tiles.map((t) => <StatTile key={t.label} label={t.label} value={t.value} tone={t.tone} />) : <SkeletonRows rows={1} />}
        </div>

        <div className={styles.two}>
          <AiSection icon={Target} title="Pipeline" description="Where each prospect is right now.">
            <div className={styles.pipeline}>
              {PIPELINE.map((s, i) => (
                <span key={s} style={{ display: 'contents' }}>
                  <button type="button" className={styles.stage} onClick={() => setStatus(status === s ? '' : s)} style={{ cursor: 'pointer', outline: status === s ? '2px solid var(--mx-brand, #dc2626)' : undefined }}>
                    <span className={styles.stageCount}>{summary?.byStatus[s] ?? 0}</span>
                    <span className={styles.stageLabel}>{STATUS_LABEL[s]}</span>
                  </button>
                  {i < PIPELINE.length - 1 && <span className={styles.arrow}>›</span>}
                </span>
              ))}
              <span className={styles.muted} style={{ marginLeft: 12 }}>
                Disqualified: {summary?.byStatus.disqualified ?? 0}
                {summary ? ` · AI this month: ${summary.aiRunsMonth} runs, ${inrCost(summary.aiCostUsdMonth, inrRate)}` : ''}
              </span>
            </div>
          </AiSection>
          <AiSection icon={Activity} title="Recent activity" description="From the audit log.">
            {activity.length ? (
              <ul className={styles.activity}>
                {activity.slice(0, 8).map((a, i) => (
                  <li key={i}>
                    <strong>{a.action}</strong> — {a.company_name}
                    <div className={styles.muted}>{a.by} · {new Date(a.at).toLocaleString()}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.body}><span className={styles.muted}>No activity yet.</span></div>
            )}
          </AiSection>
        </div>

        <AiSection icon={Building2} title="Prospects" description="Company-level records for this organisation only." padded={false}>
          <div className={styles.toolbar}>
            <div className={styles.grow}>
              <Input placeholder="Search company, industry, city or website…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search prospects" />
            </div>
            <Select value={status} onValueChange={setStatus} aria-label="Status" placeholder="All statuses">
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
            <Select value={sample} onValueChange={setSample} aria-label="Data">
              <option value="">Real and sample</option>
              <option value="real">Real only</option>
              <option value="sample">Sample only</option>
            </Select>
            {perms?.edit && (
              <CommonButton variant="ghost" leadingIcon={<FlaskConical size={15} />} onClick={addSamples} loading={busy}>
                Add sample companies
              </CommonButton>
            )}
          </div>
          {!prospects ? (
            <div className={styles.body}><SkeletonRows rows={5} /></div>
          ) : prospects.length === 0 ? (
            <EmptyState icon={Search} title="No prospects yet" message="Add a company, import a CSV, or load the clearly-labelled fictional sample companies to try the workflow." />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className={styles.table}>
                <thead>
                  <tr><th>Company</th><th>Industry</th><th>Location</th><th>Size</th><th>Score</th><th>Status</th><th>Added</th></tr>
                </thead>
                <tbody>
                  {prospects.map((p) => (
                    <tr key={p.id} className={styles.row} onClick={() => router.push(`/acquisition/${p.id}`)}>
                      <td>
                        <div className={styles.company}>{p.company_name} {p.is_sample && <SampleChip />}{p.source === 'client_master' && <ClientChip />}</div>
                        {p.website_domain && <div className={styles.muted}>{p.website_domain}</div>}
                      </td>
                      <td>{p.industry || <span className={styles.muted}>—</span>}</td>
                      <td>{[p.city, p.country].filter(Boolean).join(', ') || <span className={styles.muted}>—</span>}</td>
                      <td>{p.company_size || <span className={styles.muted}>—</span>}</td>
                      <td>{p.score_value != null ? <span className={`${styles.chip} ${styles[`chip_${p.score_band}`] || ''}`}>{p.score_value} · {p.score_band}</span> : <span className={styles.muted}>—</span>}</td>
                      <td><StatusChip status={p.status} /></td>
                      <td className={styles.muted}>{new Date(p.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AiSection>
      </div>

      {showNew && <NewProspectModal onClose={() => setShowNew(false)} onCreated={(id) => router.push(`/acquisition/${id}`)} />}
      {showClients && <ClientMasterModal onClose={() => setShowClients(false)} onCreated={(id) => router.push(`/acquisition/${id}`)} />}
      {showImport && <ImportModal onClose={() => setShowImport(false)} onDone={() => { setShowImport(false); refresh(); }} />}
    </AppShell>
  );
}

export function ProspectFields({ form, setForm }: { form: typeof EMPTY_FORM; setForm: (f: typeof EMPTY_FORM) => void }) {
  const set = (k: keyof typeof EMPTY_FORM) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className={styles.body} style={{ padding: 0 }}>
      <div className={styles.grid2}>
        <label><span className={styles.label}>Company name *</span><Input value={form.companyName} onChange={set('companyName')} maxLength={200} /></label>
        <label><span className={styles.label}>Website</span><Input value={form.website} onChange={set('website')} placeholder="company.com" maxLength={300} /></label>
        <label><span className={styles.label}>Industry</span><Input value={form.industry} onChange={set('industry')} maxLength={120} /></label>
        <label>
          <span className={styles.label}>Company size (employees)</span>
          <Select value={form.companySize} onValueChange={(v) => setForm({ ...form, companySize: v })} aria-label="Company size">
            {COMPANY_SIZES.map((s) => <option key={s} value={s}>{s || 'Unknown'}</option>)}
          </Select>
        </label>
        <label><span className={styles.label}>City</span><Input value={form.city} onChange={set('city')} maxLength={120} /></label>
        <label><span className={styles.label}>Country</span><Input value={form.country} onChange={set('country')} maxLength={120} /></label>
      </div>
      <label>
        <span className={styles.label}>Known needs / notes (company-level — no personal contact details)</span>
        <Textarea value={form.notes} onChange={set('notes')} rows={4} maxLength={4000} />
      </label>
    </div>
  );
}

function NewProspectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      const d = await api<{ id: string }>('/api/acquisition/prospects', { method: 'POST', body: JSON.stringify(form) });
      toast.success('Prospect added.');
      onCreated(d.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="New prospect" ariaLabel="New prospect" onClose={onClose} size="wide"
      footer={<><CommonButton variant="ghost" onClick={onClose}>Cancel</CommonButton><CommonButton variant="primary" onClick={save} loading={busy}>Add prospect</CommonButton></>}>
      <ProspectFields form={form} setForm={setForm} />
      {err && <div className={styles.error} style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}

interface PlanRow { line: number; status: string; reasons: string[]; value?: { companyName: string; industry: string; city: string; websiteDomain: string } }
interface Plan { fileErrors: string[]; rows: PlanRow[]; summary: { total: number; valid: number; duplicateInFile: number; duplicateExisting: number; invalid: number } }

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const [filename, setFilename] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFilename(f.name);
    setCsv(await f.text());
    setPlan(null);
    setErr('');
  };
  const run = async (commit: boolean) => {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch('/api/acquisition/prospects/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, filename, commit }) });
      const d = await res.json().catch(() => ({}));
      if (d.plan) setPlan(d.plan);
      if (!res.ok) { setErr(d.error || d.plan?.fileErrors?.join(' ') || 'Import failed.'); return; }
      if (commit) {
        toast.success(`Imported ${d.created} prospect(s).${d.duplicatesAtCommit ? ` ${d.duplicatesAtCommit} became duplicates while importing.` : ''}`);
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };
  const label: Record<string, string> = { valid: 'Will import', duplicate_in_file: 'Duplicate in file', duplicate_existing: 'Already a prospect', invalid: 'Invalid' };
  return (
    <Modal title="Import prospects from CSV" ariaLabel="Import prospects" onClose={onClose} size="wide"
      footer={<>
        <CommonButton variant="ghost" onClick={onClose}>Cancel</CommonButton>
        <CommonButton variant="secondary" onClick={() => run(false)} disabled={!csv} loading={busy && !plan}>Validate</CommonButton>
        <CommonButton variant="primary" onClick={() => run(true)} disabled={!plan || plan.summary.valid === 0 || plan.fileErrors.length > 0} loading={busy && !!plan}>
          Import {plan ? plan.summary.valid : ''} valid row(s)
        </CommonButton>
      </>}>
      <div className={styles.body} style={{ padding: 0 }}>
        <span className={styles.muted}>
          Columns: <code>Company</code> (required), <code>Website</code>, <code>Industry</code>, <code>City</code>, <code>Country</code>, <code>Size</code> (1-10, 11-50, 51-200, 201-1000, 1000+), <code>Notes</code>. Up to 1,000 rows.
          Files with email/phone/contact columns are refused — company-level data only.
        </span>
        <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} aria-label="CSV file" />
        {err && <div className={styles.error}>{err}</div>}
        {plan && !plan.fileErrors.length && (
          <>
            <div className={styles.actions}>
              <span className={`${styles.chip} ${styles.chip_qualified}`}>{plan.summary.valid} valid</span>
              <span className={`${styles.chip} ${styles.chip_researched}`}>{plan.summary.duplicateExisting} already prospects</span>
              <span className={`${styles.chip} ${styles.chip_pitch_approved}`}>{plan.summary.duplicateInFile} duplicates in file</span>
              <span className={`${styles.chip} ${styles.chip_disqualified}`}>{plan.summary.invalid} invalid</span>
            </div>
            <div className={styles.importTable}>
              <table className={styles.table}>
                <thead><tr><th>Line</th><th>Company</th><th>Result</th><th>Detail</th></tr></thead>
                <tbody>
                  {plan.rows.map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td>{r.value?.companyName || <span className={styles.muted}>—</span>}</td>
                      <td>{label[r.status]}</td>
                      <td className={styles.muted}>{r.reasons.join(' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

interface ClientCandidate {
  clientKey: string;
  displayName: string;
  city: string;
  state: string;
  projectCount: number;
  statusCounts: Record<string, number>;
  productsSupplied: string[];
  owners: string[];
  lastActivityAt: string;
  alreadyProspect: boolean;
}

// Pick an existing client (Client Master) to pitch. Company-level only: the
// list shows projects, products already supplied and owners — no contacts.
function ClientMasterModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [clients, setClients] = useState<ClientCandidate[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState('');

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const d = await api<{ clients: ClientCandidate[]; total: number }>(`/api/acquisition/client-master?q=${encodeURIComponent(q.trim())}`);
        setClients(d.clients);
        setTotal(d.total);
        setErr('');
      } catch (e) {
        setErr((e as Error).message);
        setClients([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const add = async (c: ClientCandidate) => {
    setAdding(c.clientKey);
    setErr('');
    try {
      const d = await api<{ id: string }>('/api/acquisition/client-master', { method: 'POST', body: JSON.stringify({ clientKey: c.clientKey }) });
      toast.success(`${c.displayName} added as a prospect.`);
      onCreated(d.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setAdding('');
    }
  };

  const statusText = (s: Record<string, number>) => Object.entries(s).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(' · ');
  return (
    <Modal title="Pitch an existing client" ariaLabel="Pick a client from Client Master" onClose={onClose} size="wide"
      footer={<CommonButton variant="ghost" onClick={onClose}>Close</CommonButton>}>
      <div className={styles.body} style={{ padding: 0 }}>
        <span className={styles.muted}>
          Clients from Client Master ({total}). Only company-level details are copied: projects and the products we already supply, so the AI can
          suggest what they do not have yet. Contact details stay in the CRM.
        </span>
        <Input placeholder="Search client, city, product or owner…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" autoFocus />
        {err && <div className={styles.error}>{err}</div>}
        {!clients ? (
          <SkeletonRows rows={4} />
        ) : clients.length === 0 ? (
          <EmptyState icon={Users} title="No clients found" message={q ? 'Try another search.' : 'Client Master has no clients with a company name yet.'} />
        ) : (
          <div className={styles.importTable}>
            <table className={styles.table}>
              <thead><tr><th>Client</th><th>Projects</th><th>Already supplied</th><th>Owner</th><th /></tr></thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.clientKey}>
                    <td>
                      <div className={styles.company}>{c.displayName}</div>
                      <div className={styles.muted}>{[c.city, c.state].filter(Boolean).join(', ') || '—'}</div>
                    </td>
                    <td>{c.projectCount}<div className={styles.muted}>{statusText(c.statusCounts)}</div></td>
                    <td>{c.productsSupplied.join(', ') || <span className={styles.muted}>None recorded</span>}</td>
                    <td>{c.owners.join(', ') || <span className={styles.muted}>—</span>}</td>
                    <td>
                      {c.alreadyProspect ? (
                        <span className={styles.muted}>Already a prospect</span>
                      ) : (
                        <CommonButton variant="secondary" onClick={() => add(c)} loading={adding === c.clientKey} disabled={!!adding}>Add</CommonButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
