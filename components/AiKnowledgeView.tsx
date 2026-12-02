'use client';

import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';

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

const STATUS_CLASS: Record<string, string> = {
  approved: historyStyles.statusConfirmed,
  draft: historyStyles.statusPending,
  archived: historyStyles.statusNotStarted
};

export default function AiKnowledgeView() {
  const [data, setData] = useState<Payload | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  const [newDept, setNewDept] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newKind, setNewKind] = useState('faq');
  const [newBody, setNewBody] = useState('');
  const [creating, setCreating] = useState(false);

  async function load() {
    setError('');
    try {
      const response = await fetch('/api/ai/knowledge');
      if (!response.ok) throw new Error(String(response.status));
      setData((await response.json()) as Payload);
    } catch {
      setError('Could not load the knowledge base.');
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

  async function setStatus(entry: Entry, status: string) {
    setBusyId(entry.id);
    setError('');
    try {
      const response = await fetch('/api/ai/knowledge', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: entry.id, status })
      });
      if (!response.ok) throw new Error(String(response.status));
      await load();
    } catch {
      setError('Could not change that entry.');
    } finally {
      setBusyId('');
    }
  }

  async function create() {
    if (!newDept || !newTitle.trim() || !newBody.trim()) return;
    setCreating(true);
    setError('');
    try {
      const response = await fetch('/api/ai/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ departmentId: newDept, title: newTitle, kind: newKind, body: newBody })
      });
      if (!response.ok) throw new Error(String(response.status));
      setNewTitle('');
      setNewBody('');
      await load();
    } catch {
      setError('Could not create that draft.');
    } finally {
      setCreating(false);
    }
  }

  const content = !data ? (
    error ? <div className={historyStyles.loginError}>{error}</div> : <SkeletonRows rows={6} />
  ) : (
    <>
      <AiAdminTabs active="/ai/knowledge" isAiAdmin={Boolean(data.isAiAdmin)} />
      {error && <div className={historyStyles.loginError}>{error}</div>}

      <div className={historyStyles.historyCard}>
        <p className={historyStyles.sub}>
          Only <strong>approved</strong> entries ever reach the model, and every factual claim in a drafted
          reply has to cite one. An entry past its review date is still sent, but labelled as possibly out of
          date &mdash; dropping it would quietly make the AI less useful, while flagging it gets it fixed.
        </p>
        <p className={historyStyles.sub}>
          <strong>Editing the title, body, kind or attributes of an approved entry returns it to draft.</strong>{' '}
          Approval is what lets text reach a prompt, so changed words need approving again. Changing only the
          review or effective date does not.
        </p>
      </div>

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Conflicts</h3>
        {data.conflicts.length === 0 ? (
          <p className={historyStyles.sub}>
            No conflicts found among {data.comparable} comparable {data.comparable === 1 ? 'entry' : 'entries'}.
            {data.withoutAttributes > 0 && (
              <>
                {' '}
                {data.withoutAttributes} approved {data.withoutAttributes === 1 ? 'entry carries' : 'entries carry'}{' '}
                no attributes, so there was nothing to compare for{' '}
                {data.withoutAttributes === 1 ? 'it' : 'them'}. &ldquo;No conflicts&rdquo; and &ldquo;nothing to
                compare&rdquo; are not the same thing.
              </>
            )}
          </p>
        ) : (
          <div className={historyStyles.tableWrap}>
            <table className={historyStyles.table}>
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
                    <td>{c.attribute}</td>
                    <td>
                      {c.values.map((v) => (
                        <div key={v.entryId}>
                          <strong>{v.value}</strong> &mdash; {v.title}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Add a draft</h3>
        <p className={historyStyles.sub}>
          New entries are always drafts. Approving is a separate, audited step by someone who may approve for
          that department.
        </p>
        <label className={historyStyles.loginField}>
          Department
          <select className={historyStyles.plainSelect} value={newDept} onChange={(e) => setNewDept(e.target.value)}>
            <option value="">Choose…</option>
            {departments
              .filter((d) => !data.managedDepartmentIds || data.managedDepartmentIds.length === 0 || data.managedDepartmentIds.includes(d.id))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </label>
        <label className={historyStyles.loginField}>
          Kind
          <select className={historyStyles.plainSelect} value={newKind} onChange={(e) => setNewKind(e.target.value)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className={historyStyles.loginField}>
          Title
          <input type="text" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        </label>
        <label className={historyStyles.loginField}>
          Body
          <textarea rows={6} value={newBody} onChange={(e) => setNewBody(e.target.value)} />
        </label>
        <button
          type="button"
          className={historyStyles.actionBtnPrimary}
          disabled={creating || !newDept || !newTitle.trim() || !newBody.trim()}
          onClick={create}
        >
          {creating ? 'Saving…' : 'Save draft'}
        </button>
      </div>

      <div className={historyStyles.tableWrap}>
        <table className={historyStyles.table}>
          <thead>
            <tr>
              <th>Title</th>
              <th>Department</th>
              <th>Kind</th>
              <th>Status</th>
              <th>Tokens</th>
              <th>Review by</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {data.entries.map((entry) => (
              <tr key={entry.id} className={entry.stale ? historyStyles.rowHighlighted : ''}>
                <td className={historyStyles.truncateCell}>
                  {entry.title}
                  <div className={historyStyles.small}>v{entry.version}</div>
                </td>
                <td>{deptName(entry.department_id)}</td>
                <td>{entry.kind}</td>
                <td>
                  <span className={`${historyStyles.statusBadge} ${STATUS_CLASS[entry.status] ?? ''}`}>
                    {entry.status}
                  </span>
                  {entry.stale && <div className={historyStyles.small}>past review date</div>}
                </td>
                <td className={historyStyles.num}>{entry.token_estimate}</td>
                <td className={historyStyles.cellDate}>{entry.review_by || '—'}</td>
                <td className={historyStyles.rowActionsInline}>
                  {entry.status !== 'approved' && (
                    <button
                      type="button"
                      className={historyStyles.rowActionPrimary}
                      disabled={busyId === entry.id}
                      onClick={() => setStatus(entry, 'approved')}
                    >
                      Approve
                    </button>
                  )}
                  {entry.status === 'approved' && (
                    <button
                      type="button"
                      className={historyStyles.rowAction}
                      disabled={busyId === entry.id}
                      onClick={() => setStatus(entry, 'draft')}
                    >
                      Unapprove
                    </button>
                  )}
                  {entry.status !== 'archived' && (
                    <button
                      type="button"
                      className={historyStyles.rowActionDanger}
                      disabled={busyId === entry.id}
                      onClick={() => setStatus(entry, 'archived')}
                    >
                      Archive
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {data.entries.length === 0 && (
              <tr>
                <td colSpan={7}>
                  Nothing here yet. Until a department has approved entries, every analysis for it will cite
                  nothing and hand off to a human.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <AppShell title="AI Knowledge" subtitle="Approved product knowledge the AI may cite, per department">
      {content}
    </AppShell>
  );
}
