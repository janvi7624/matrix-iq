'use client';

import { useEffect, useMemo, useState } from 'react';
import { BookOpen, GitCompareArrows, Info, Plus } from 'lucide-react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import CommonButton from './ui/CommonButton';
import EmptyState from './ui/EmptyState';
import { Field, FieldRow } from './ui/Field';
import { useToast } from './ui/ToastProvider';
import { AiNotice, AiPill, AiSection, aiStyles } from './ai/AiUi';
import { usePersistentFilter } from '@/lib/persistentFilter';

interface Entry {
  id: string;
  department_id: string;
  title: string;
  body: string;
  kind: string;
  status: string;
  version: number;
  review_by: string;
  token_estimate: number;
  attributes: Record<string, unknown>;
  stale: boolean;
}

interface Conflict {
  department_id: string;
  attribute: string;
  values: { entryId: string; title: string; value: string }[];
}

interface Payload {
  entries: Entry[];
  conflicts: Conflict[];
  comparable: number;
  withoutAttributes: number;
  managedDepartmentIds?: string[];
  isAiAdmin?: boolean;
}

interface Department {
  id: string;
  name: string;
}

const KINDS = ['spec', 'faq', 'service', 'pricing_rule', 'policy', 'brochure'];
const KIND_LABEL: Record<string, string> = {
  spec: 'Specification',
  faq: 'FAQ',
  service: 'Service',
  pricing_rule: 'Pricing rule',
  policy: 'Policy',
  brochure: 'Brochure'
};
const STATUS_TONE: Record<string, 'on' | 'off' | 'warn'> = { approved: 'on', draft: 'warn', archived: 'off' };
const STATUS_LABEL: Record<string, string> = { approved: 'Approved', draft: 'Draft', archived: 'Archived' };

export default function AiKnowledgeView() {
  const toast = useToast();
  const [data, setData] = useState<Payload | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [statusFilter, setStatusFilter] = usePersistentFilter('ai.knowledge.status', '');

  const [newDept, setNewDept] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newKind, setNewKind] = useState('faq');
  const [newBody, setNewBody] = useState('');
  const [creating, setCreating] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  async function load() {
    try {
      const response = await fetch('/api/ai/knowledge');
      if (!response.ok) throw new Error(String(response.status));
      setData((await response.json()) as Payload);
      setLoadError('');
    } catch {
      setLoadError('Could not load the knowledge base.');
    }
  }

  useEffect(() => {
    load();
    fetch('/api/departments')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setDepartments(Array.isArray(d) ? (d as Department[]) : []))
      .catch(() => setDepartments([]));
  }, []);

  const deptName = (id: string) => departments.find((d) => d.id === id)?.name ?? id.slice(0, 8);

  const counts = useMemo(() => {
    const e = data?.entries ?? [];
    return { all: e.length, approved: e.filter((x) => x.status === 'approved').length, draft: e.filter((x) => x.status === 'draft').length, archived: e.filter((x) => x.status === 'archived').length };
  }, [data]);
  const shown = (data?.entries ?? []).filter((e) => !statusFilter || e.status === statusFilter);

  async function setStatus(entry: Entry, status: string) {
    setBusyId(entry.id);
    try {
      const response = await fetch('/api/ai/knowledge', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: entry.id, status })
      });
      if (!response.ok) throw new Error(String(response.status));
      await load();
      toast.success(`"${entry.title}" is now ${STATUS_LABEL[status]?.toLowerCase() ?? status}.`);
    } catch {
      toast.error('Could not change that entry.');
    } finally {
      setBusyId('');
    }
  }

  async function create() {
    if (!newDept || !newTitle.trim() || !newBody.trim()) return;
    setCreating(true);
    try {
      const response = await fetch('/api/ai/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ departmentId: newDept, title: newTitle, kind: newKind, body: newBody })
      });
      if (!response.ok) throw new Error(String(response.status));
      setNewTitle('');
      setNewBody('');
      setFormOpen(false);
      await load();
      toast.success('Draft saved. Approve it to let the AI use it.');
    } catch {
      toast.error('Could not create that draft.');
    } finally {
      setCreating(false);
    }
  }

  const deptOptions = departments.filter(
    (d) => !data?.managedDepartmentIds || data.managedDepartmentIds.length === 0 || data.managedDepartmentIds.includes(d.id)
  );

  const content = !data ? (
    loadError ? <AiNotice tone="error">{loadError}</AiNotice> : <SkeletonRows rows={6} />
  ) : (
    <div className={aiStyles.stack}>
      <AiAdminTabs active="/ai/knowledge" isAiAdmin={Boolean(data.isAiAdmin)} />

      <AiSection icon={Info} title="How knowledge is used" padded>
        <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, fontSize: 13, lineHeight: 1.5, color: 'var(--mx-ink-muted)' }}>
          <li>Only <strong>approved</strong> entries reach the AI, and every factual claim in a drafted reply must cite one.</li>
          <li>An entry past its <strong>review date</strong> is still sent but labelled possibly out of date — so it gets fixed rather than silently dropped.</li>
          <li><strong>Editing the title, body, kind or attributes of an approved entry returns it to draft</strong>; it must be approved again. Changing only the review or effective date does not.</li>
        </ul>
      </AiSection>

      <AiSection
        icon={Plus}
        title="Add knowledge"
        description="New entries are always drafts. Approving is a separate, audited step."
        aside={
          !formOpen && (
            <CommonButton variant="primary" size="sm" leadingIcon={<Plus size={14} />} onClick={() => setFormOpen(true)}>
              New entry
            </CommonButton>
          )
        }
        padded={formOpen}
      >
        {formOpen && (
          <div style={{ display: 'grid', gap: 12 }}>
            <FieldRow>
              <Field label="Department *">
                <Select value={newDept} onChange={(e) => setNewDept(e.target.value)}>
                  <option value="">Choose a department…</option>
                  {deptOptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Kind">
                <Select value={newKind} onChange={(e) => setNewKind(e.target.value)}>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldRow>
            <Field label="Title *">
              <Input type="text" value={newTitle} placeholder="e.g. Video bar — supported room sizes" onChange={(e) => setNewTitle(e.target.value)} />
            </Field>
            <Field label="Body *">
              <Textarea rows={6} value={newBody} placeholder="The facts the AI may quote, in plain language." onChange={(e) => setNewBody(e.target.value)} />
            </Field>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <CommonButton variant="secondary" size="md" onClick={() => setFormOpen(false)} disabled={creating}>
                Cancel
              </CommonButton>
              <CommonButton variant="primary" size="md" disabled={creating || !newDept || !newTitle.trim() || !newBody.trim()} onClick={create}>
                {creating ? 'Saving…' : 'Save draft'}
              </CommonButton>
            </div>
          </div>
        )}
      </AiSection>

      <AiSection
        icon={GitCompareArrows}
        title="Conflicts"
        description="Approved entries in the same department that state different values for the same attribute."
        aside={data.conflicts.length ? <AiPill tone="bad">{data.conflicts.length} found</AiPill> : <AiPill tone="on">None</AiPill>}
        padded={data.conflicts.length === 0}
      >
        {data.conflicts.length === 0 ? (
          <p className={aiStyles.muted} style={{ margin: 0 }}>
            No conflicts among {data.comparable} comparable {data.comparable === 1 ? 'entry' : 'entries'}.
            {data.withoutAttributes > 0 &&
              ` ${data.withoutAttributes} approved ${data.withoutAttributes === 1 ? 'entry has' : 'entries have'} no attributes, so ${data.withoutAttributes === 1 ? 'it was' : 'they were'} not compared — "no conflicts" is not the same as "nothing to compare".`}
          </p>
        ) : (
          <div className={aiStyles.tableWrap} style={{ margin: '0 -20px' }}>
            <table className={aiStyles.table}>
              <thead>
                <tr>
                  <th>Department</th>
                  <th>Attribute</th>
                  <th>Disagreeing entries</th>
                </tr>
              </thead>
              <tbody>
                {data.conflicts.map((c) => (
                  <tr key={`${c.department_id}-${c.attribute}`}>
                    <td>{deptName(c.department_id)}</td>
                    <td className={aiStyles.mono}>{c.attribute}</td>
                    <td>
                      {c.values.map((v) => (
                        <div key={v.entryId}>
                          <strong>{v.value}</strong> <span className={aiStyles.muted}>— {v.title}</span>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AiSection>

      <AiSection
        icon={BookOpen}
        title="Entries"
        aside={
          <div style={{ minWidth: 180 }}>
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
              <option value="">All ({counts.all})</option>
              <option value="approved">Approved ({counts.approved})</option>
              <option value="draft">Draft ({counts.draft})</option>
              <option value="archived">Archived ({counts.archived})</option>
            </Select>
          </div>
        }
      >
        {shown.length === 0 ? (
          <div style={{ padding: '12px 0' }}>
            <EmptyState
              icon={BookOpen}
              title={data.entries.length ? 'No entries with this status' : 'No knowledge yet'}
              message={data.entries.length ? undefined : 'Until a department has approved entries, every analysis for it cites nothing and hands off to a person.'}
            />
          </div>
        ) : (
          <div className={aiStyles.tableWrap} style={{ margin: '0 -20px' }}>
            <table className={aiStyles.table}>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Department</th>
                  <th>Kind</th>
                  <th>Status</th>
                  <th className={aiStyles.num}>Tokens</th>
                  <th>Review by</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => (
                  <tr key={entry.id}>
                    <td style={{ maxWidth: 300 }}>
                      <strong>{entry.title}</strong>
                      <div className={aiStyles.muted}>v{entry.version}</div>
                    </td>
                    <td>{deptName(entry.department_id)}</td>
                    <td>{KIND_LABEL[entry.kind] ?? entry.kind}</td>
                    <td>
                      <AiPill tone={STATUS_TONE[entry.status] ?? 'off'}>{STATUS_LABEL[entry.status] ?? entry.status}</AiPill>
                      {entry.stale && (
                        <div style={{ marginTop: 4 }}>
                          <AiPill tone="bad">Past review date</AiPill>
                        </div>
                      )}
                    </td>
                    <td className={aiStyles.num}>{entry.token_estimate}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{entry.review_by || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                        {entry.status !== 'approved' && (
                          <CommonButton variant="success" size="sm" disabled={busyId === entry.id} onClick={() => setStatus(entry, 'approved')}>
                            Approve
                          </CommonButton>
                        )}
                        {entry.status === 'approved' && (
                          <CommonButton variant="secondary" size="sm" disabled={busyId === entry.id} onClick={() => setStatus(entry, 'draft')}>
                            Unapprove
                          </CommonButton>
                        )}
                        {entry.status !== 'archived' && (
                          <CommonButton variant="destructive" size="sm" disabled={busyId === entry.id} onClick={() => setStatus(entry, 'archived')}>
                            Archive
                          </CommonButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AiSection>
    </div>
  );

  return (
    <AppShell title="AI Knowledge" subtitle="Approved product knowledge the AI may cite, per department">
      {content}
    </AppShell>
  );
}
