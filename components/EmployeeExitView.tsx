'use client';

import { ReactNode, useEffect, useState } from 'react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import Table from './ui/Table';
import ErrorState from './ui/ErrorState';
import EmptyState from './ui/EmptyState';
import { Skeleton, SkeletonDetail, SkeletonTable } from './ui/Skeleton';
import Modal, { ModalOkButton } from './ui/Modal';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { formatMoney } from '@/lib/format';
import { STAGE_LABEL } from '@/lib/projectStages';
import { ProjectRecord, QuotationRecord } from '@/lib/types';
import calcStyles from './calculator.module.css';
import exitStyles from './employeeExit.module.css';
import Select from '@/components/ui/Select';
import { AlertTriangle, CheckCircle2, ClipboardList, FileText, FolderKanban, LifeBuoy, ListChecks, Megaphone, UserRound, Wrench } from 'lucide-react';

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

interface Candidate {
  id: string;
  username: string;
  name: string;
  department: string;
  designation: string;
}

interface WorkItem {
  id: string;
  label: string;
  status: string;
}

interface QuotationItem extends WorkItem {
  total: number;
}

interface ProjectItem extends WorkItem {
  remarks: string;
  address: string;
}

interface ExitSummary {
  employee: { id: string; username: string; name: string; department: string; designation: string };
  eligibleReplacements: Candidate[];
  projects: ProjectItem[];
  tasks: WorkItem[];
  leads: WorkItem[];
  quotations: QuotationItem[];
  generalTasks: WorkItem[];
  marketingRequests: WorkItem[];
  marketingTech: WorkItem[];
  supportTickets: WorkItem[];
  /** TMS projects they manage: kept as they are, under their name. */
  keptTmsProjects: WorkItem[];
}

// Every kind of work a person can own. What a given employee has depends on
// their role (sales, technical, marketing, HR, support); only the groups with
// open items are shown, so each exit lists exactly that person's
// responsibilities.
type GroupKey = 'projects' | 'tasks' | 'leads' | 'quotations' | 'generalTasks' | 'marketingRequests' | 'marketingTech' | 'supportTickets';
const GROUPS: { key: GroupKey; title: string; short: string; icon: ReactNode; kind?: 'project' | 'quotation' }[] = [
  { key: 'projects', title: 'Sales Projects', short: 'Projects', icon: <FolderKanban />, kind: 'project' },
  { key: 'leads', title: 'Open Leads', short: 'Leads', icon: <UserRound /> },
  { key: 'quotations', title: 'Open Quotations', short: 'Quotations', icon: <FileText />, kind: 'quotation' },
  { key: 'tasks', title: 'Technical Tasks', short: 'Technical tasks', icon: <ClipboardList /> },
  { key: 'generalTasks', title: 'Assigned Tasks', short: 'Tasks', icon: <ListChecks /> },
  { key: 'marketingRequests', title: 'Marketing Requests', short: 'Marketing', icon: <Megaphone /> },
  { key: 'marketingTech', title: 'Marketing Technical Reviews', short: 'Tech reviews', icon: <Wrench /> },
  { key: 'supportTickets', title: 'Support Tickets', short: 'Support', icon: <LifeBuoy /> }
];
const itemsOf = (s: ExitSummary, key: GroupKey): WorkItem[] => (s[key] as WorkItem[] | undefined) ?? [];
const allItemsOf = (s: ExitSummary): WorkItem[] => GROUPS.flatMap((g) => itemsOf(s, g.key));

type Assignments = Record<string, string>; // itemId -> newOwnerId

interface EmployeeExitViewProps {
  /** Renders without its own AppShell/Sidebar — for hosting inside a Modal
      from User Management's row-action menu instead of as its own route. */
  embedded?: boolean;
  /** Pre-selects this employee and hides the picker — set when opened from a
      specific row rather than navigated to directly. */
  initialEmployeeId?: string;
  /** Called once the reassignment commits successfully — lets the embedding
      page (User Management) close its modal and refresh its own list, since
      the exited employee's status just flipped to inactive. */
  onDone?: () => void;
}

export default function EmployeeExitView({ embedded, initialEmployeeId, onDone }: EmployeeExitViewProps = {}) {
  const toast = useToast();
  const confirm = useConfirm();

  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [candidatesError, setCandidatesError] = useState('');
  const [selectedId, setSelectedId] = useState('');

  const [summary, setSummary] = useState<ExitSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  const [assignments, setAssignments] = useState<Assignments>({});
  const [bulkOwner, setBulkOwner] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ reassignedCounts: Record<string, number>; employeeStatus: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);

  // Removing the employee once their work is handed over. A soft delete —
  // db/models/user.js is paranoid — so every project, quotation and audit
  // row that references them keeps its history; they just stop appearing in
  // lists and pickers. The route re-checks department scope, that the
  // employee really is already exited, and that nothing of theirs is still
  // open, so this button cannot be used to skip the reassignment above.
  async function deleteEmployee() {
    const name = summary?.employee.name || 'this employee';
    const ok = await confirm({
      message: `Delete ${name}? They will be removed from every list and picker. Their past projects, quotations and history stay intact, and this is not reversible from the app.`,
      confirmLabel: 'Delete employee',
      danger: true
    });
    if (!ok) return;

    setDeleting(true);
    try {
      const response = await fetch(`/api/employee-exit/${selectedId}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({} as { error?: string }));
        toast.error(body.error || 'Could not delete this employee.');
        return;
      }
      toast.success(`${name} deleted.`);
      setDeleted(true);
      // Lets User Management close its modal and refresh — the row has to
      // disappear from its list, not just change status.
      onDone?.();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setDeleting(false);
    }
  }

  // Record detail popup — "Record" only ever showed a bare label (project
  // client name / quotation number) with nothing else, so a manager had no
  // way to tell what the work actually was before choosing who to hand it
  // to. Fetches the real record on demand from the existing single-record
  // APIs (already correctly authorized for a department manager viewing
  // their own team's records — same resolveVisibilityScope check this
  // module's own candidate/summary routes use).
  const [detailTarget, setDetailTarget] = useState<{ kind: 'project' | 'quotation'; id: string } | null>(null);
  const [detailData, setDetailData] = useState<ProjectRecord | QuotationRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  function openDetail(kind: 'project' | 'quotation', id: string) {
    setDetailTarget({ kind, id });
    setDetailData(null);
    setDetailError('');
    setDetailLoading(true);
    fetch(kind === 'project' ? `/api/projects/${id}` : `/api/quotations/${id}`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((body) => setDetailData(kind === 'project' ? body.project : body))
      .catch(() => setDetailError('Could not load the full details for this record.'))
      .finally(() => setDetailLoading(false));
  }

  useEffect(() => {
    fetch('/api/employee-exit/candidates')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((json: { candidates: Candidate[] }) => setCandidates(json.candidates))
      .catch(() => setCandidatesError('Could not load the employee list.'));
  }, []);

  useEffect(() => {
    if (initialEmployeeId) loadSummary(initialEmployeeId);
  }, [initialEmployeeId]);

  function loadSummary(userId: string) {
    setSelectedId(userId);
    setSummary(null);
    setResult(null);
    setAssignments({});
    setBulkOwner('');
    if (!userId) return;
    setSummaryLoading(true);
    setSummaryError('');
    fetch(`/api/employee-exit/${encodeURIComponent(userId)}/summary`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((json: ExitSummary) => setSummary(json))
      .catch(() => setSummaryError('Could not load this employee’s assigned work.'))
      .finally(() => setSummaryLoading(false));
  }

  function applyToAll() {
    if (!summary || !bulkOwner) return;
    const next: Assignments = {};
    for (const item of allItemsOf(summary)) next[item.id] = bulkOwner;
    setAssignments(next);
  }

  const totalItems = summary ? allItemsOf(summary).length : 0;
  const assignedCount = summary ? allItemsOf(summary).filter((item) => assignments[item.id]).length : 0;
  const shownGroups = summary ? GROUPS.filter((g) => itemsOf(summary, g.key).length > 0) : [];
  const keptTms = summary?.keptTmsProjects ?? [];
  const allAssigned = summary ? Object.keys(assignments).length === totalItems && totalItems > 0 : false;

  async function handleSubmit() {
    if (!summary) return;
    const ok = await confirm({
      title: 'Confirm reassignment',
      message: `Reassign ${shownGroups.map((g) => `${itemsOf(summary, g.key).length} ${g.short.toLowerCase()}`).join(', ') || 'nothing'} from ${summary.employee.name}, and mark them inactive?${keptTms.length ? ` Their ${keptTms.length} TMS project(s) stay as they are, under their name.` : ''}`,
      confirmLabel: 'Reassign & Mark Inactive',
      danger: true
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      const body = {
        reassignments: Object.fromEntries(GROUPS.map((g) => [g.key, itemsOf(summary, g.key).map((i) => ({ id: i.id, newOwnerId: assignments[i.id] }))])),
        setInactive: true
      };
      const response = await fetch(`/api/employee-exit/${encodeURIComponent(summary.employee.id)}/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(json.error || 'Could not complete the reassignment.');
        return;
      }
      setResult(json);
      toast.success('Employee marked inactive and work reassigned.');
    } catch {
      toast.error('Could not reach the server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setSelectedId('');
    setSummary(null);
    setResult(null);
    setAssignments({});
  }

  function renderGroup(title: string, icon: ReactNode, items: WorkItem[], kind?: 'project' | 'quotation') {
    if (!summary) return null;
    const done = items.filter((item) => assignments[item.id]).length;
    return (
      <div className={calcStyles.sectionPanel}>
        <div className={exitStyles.groupHeader}>
          <h3 className={exitStyles.groupTitle}>
            {icon}
            {title}
            <span className={exitStyles.groupCount}>{items.length}</span>
          </h3>
          {items.length > 0 && (
            <span className={`${exitStyles.groupProgress} ${done === items.length ? exitStyles.groupProgressDone : ''}`}>
              {done} of {items.length} assigned
            </span>
          )}
        </div>
        {items.length === 0 ? (
          <p className={exitStyles.emptyGroup}>Nothing open.</p>
        ) : (
          <Table
            columns={[
              {
                key: 'label',
                header: 'Record',
                render: (row: WorkItem) =>
                  kind ? (
                    <CommonButton variant="link" size="sm" onClick={() => openDetail(kind, row.id)}>
                      {row.label}
                    </CommonButton>
                  ) : (
                    row.label
                  )
              },
              ...(kind === 'project' ? [
                {
                  key: 'remark',
                  header: 'Remark',
                  render: (row: WorkItem) => (row as ProjectItem).remarks || '—'
                },
                {
                  key: 'address',
                  header: 'Address',
                  render: (row: WorkItem) => (row as ProjectItem).address || '—'
                }
              ] : []),
              ...(kind === 'quotation' ? [{
                key: 'amount',
                header: 'Amount',
                render: (row: WorkItem) => formatMoney((row as QuotationItem).total)
              }] : []),
              {
                key: 'newOwner',
                header: 'Reassign To',
                render: (row: WorkItem) => (
                  <Select
                    dropdownSize="sm"
                    value={assignments[row.id] || ''}
                    onChange={(e) => setAssignments((prev) => ({ ...prev, [row.id]: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {summary.eligibleReplacements.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </Select>
                )
              }
            ]}
            rows={items}
            rowKey={(row) => row.id}
          />
        )}
      </div>
    );
  }

  // TMS projects they manage are not handed over: each stays exactly as it is,
  // under this employee's name (like their reimbursements). Their open TMS
  // tasks are in the "TMS Tasks" group above.
  function renderKeptTms() {
    return (
      <div className={calcStyles.sectionPanel}>
        <div className={exitStyles.groupHeader}>
          <h3 className={exitStyles.groupTitle}>
            <FolderKanban />
            TMS Projects — stay as they are
            <span className={exitStyles.groupCount}>{keptTms.length}</span>
          </h3>
        </div>
        <p className={exitStyles.emptyGroup}>
          These projects keep {summary?.employee.name || 'this employee'} as project manager, with their name, after the exit — nothing to reassign.
        </p>
        <Table
          columns={[
            { key: 'label', header: 'Project', render: (row: WorkItem) => row.label },
            { key: 'status', header: 'Status', render: (row: WorkItem) => row.status.replace(/_/g, ' ') }
          ]}
          rows={keptTms}
          rowKey={(row) => row.id}
        />
      </div>
    );
  }

  const progressPct = totalItems > 0 ? Math.round((assignedCount / totalItems) * 100) : 0;

  const content = (
    <>
      {initialEmployeeId ? null : candidatesError ? (
        <ErrorState message={candidatesError} />
      ) : (
        <>
          <h2 className={`${calcStyles.h2} ${calcStyles.h2Flush}`}>Select Employee</h2>
          <div className={calcStyles.sectionPanel}>
            {!candidates ? (
              <Skeleton width={320} height={44} radius={12} style={{ maxWidth: '100%' }} />
            ) : (
              <div className={exitStyles.pickerRow}>
                <Select auto value={selectedId} onChange={(e) => loadSummary(e.target.value)} aria-label="Employee">
                  <option value="">Select an employee…</option>
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}{c.department ? ` (${c.department})` : ''}</option>
                  ))}
                </Select>
                {!selectedId && (
                  <span className={exitStyles.pickerHint}>Pick the departing employee to see everything they still own.</span>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {!initialEmployeeId && candidates && candidates.length === 0 && !candidatesError && (
        <EmptyState title="No employees to manage" message="You don't currently manage any active employees other than yourself." />
      )}

      {summaryLoading && <SkeletonTable columns={3} rows={4} />}
      {summaryError && <ErrorState message={summaryError} onRetry={() => loadSummary(selectedId)} />}

      {summary && !result && (
        <>
          <h2 className={initialEmployeeId ? `${calcStyles.h2} ${calcStyles.h2Flush}` : calcStyles.h2}>Departing Employee</h2>
          <div className={calcStyles.sectionPanel}>
            <div className={exitStyles.employeeCard}>
              <span className={exitStyles.avatar} aria-hidden="true">{initials(summary.employee.name || summary.employee.username)}</span>
              <div className={exitStyles.employeeInfo}>
                <span className={exitStyles.employeeName}>{summary.employee.name || summary.employee.username}</span>
                <span className={exitStyles.employeeMeta}>
                  {[summary.employee.designation, summary.employee.department, summary.employee.username].filter(Boolean).join(' · ')}
                </span>
              </div>
            </div>
            <div className={exitStyles.countGrid}>
              {([
                ...shownGroups.map((g) => [g.short, itemsOf(summary, g.key).length]),
                ...(keptTms.length ? [['TMS projects (kept)', keptTms.length]] : [])
              ] as [string, number][]).map(([label, count]) => (
                <div key={label} className={exitStyles.countTile}>
                  <div className={exitStyles.countLabel}>{label}</div>
                  <div className={`${exitStyles.countValue} ${count === 0 ? exitStyles.countValueZero : ''}`}>{count}</div>
                </div>
              ))}
            </div>
          </div>

          {summary.eligibleReplacements.length === 0 ? (
            <EmptyState title="No eligible replacements" message="There are no other active employees within your scope to reassign work to." />
          ) : totalItems === 0 ? (
            <>
              <EmptyState title="Nothing currently open" message="This employee has no open work to reassign." />
              {keptTms.length > 0 && renderKeptTms()}
              <div className={exitStyles.actionBar}>
                <div className={exitStyles.progressWrap}>
                  <span className={exitStyles.progressText}>Ready to mark inactive</span>
                </div>
                <CommonButton variant="destructive" loading={submitting} loadingLabel="Marking inactive…" onClick={handleSubmit}>
                  Mark Inactive
                </CommonButton>
              </div>
            </>
          ) : (
            <>
              <h2 className={calcStyles.h2}>Reassign Work</h2>
              <div className={calcStyles.sectionPanel}>
                <div className={exitStyles.bulkBar}>
                  <span className={exitStyles.bulkLabel}>Hand everything to one person</span>
                  <Select auto value={bulkOwner} onChange={(e) => setBulkOwner(e.target.value)} aria-label="Reassign everything to">
                    <option value="">Reassign everything to…</option>
                    {summary.eligibleReplacements.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </Select>
                  <CommonButton variant="secondary" onClick={applyToAll} disabled={!bulkOwner}>Apply to all</CommonButton>
                </div>
              </div>

              {shownGroups.map((g) => <div key={g.key}>{renderGroup(g.title, g.icon, itemsOf(summary, g.key), g.kind)}</div>)}
              {keptTms.length > 0 && renderKeptTms()}

              <div className={exitStyles.actionBar}>
                <div className={exitStyles.progressWrap}>
                  <span className={exitStyles.progressText}>
                    {assignedCount} of {totalItems} records assigned
                    {!allAssigned && <span className={exitStyles.progressHint}> — choose a new owner for every record to continue</span>}
                  </span>
                  <div className={exitStyles.progressTrack}>
                    <div className={`${exitStyles.progressFill} ${allAssigned ? exitStyles.progressFillDone : ''}`} style={{ width: `${progressPct}%` }} />
                  </div>
                </div>
                <CommonButton variant="destructive" loading={submitting} loadingLabel="Reassigning…" onClick={handleSubmit} disabled={!allAssigned}>
                  Reassign &amp; Mark Inactive
                </CommonButton>
              </div>
            </>
          )}
        </>
      )}

      {result && (
        <div className={calcStyles.sectionPanel}>
          <div className={exitStyles.resultHeader}>
            <span className={exitStyles.resultIcon} aria-hidden="true"><CheckCircle2 /></span>
            <div>
              <h3 className={exitStyles.resultTitle}>Exit completed</h3>
              <p className={exitStyles.resultSub}>
                Employee status:{' '}
                <span className={`${exitStyles.statusPill} ${deleted ? exitStyles.statusPillDeleted : ''}`}>{deleted ? 'deleted' : result.employeeStatus}</span>
              </p>
            </div>
          </div>

          <div className={exitStyles.countGrid}>
            {(GROUPS.filter((g) => result.reassignedCounts[g.key]).map((g) => [g.short, result.reassignedCounts[g.key]]) as [string, number][]).map(([label, count]) => (
              <div key={label} className={exitStyles.countTile}>
                <div className={exitStyles.countLabel}>{label} reassigned</div>
                <div className={`${exitStyles.countValue} ${!count ? exitStyles.countValueZero : ''}`}>{count ?? 0}</div>
              </div>
            ))}
          </div>

          {/* Offered here rather than left as a permanent inactive account:
              the work is handed over at this point, so there is nothing left
              for the account to hold. Available to a department manager for
              their own people — the route enforces that scope, exactly as
              the summary and commit steps above do. */}
          {!deleted && result.employeeStatus === 'inactive' && (
            <div className={exitStyles.deleteNote}>
              <AlertTriangle aria-hidden="true" />
              <span>
                This account is now inactive. If they have left for good you can remove it entirely —
                past projects, quotations and history are kept either way.
              </span>
            </div>
          )}

          <div className={exitStyles.resultActions}>
            {!deleted && result.employeeStatus === 'inactive' && (
              <CommonButton variant="destructive" loading={deleting} loadingLabel="Deleting…" onClick={deleteEmployee}>
                Delete Employee
              </CommonButton>
            )}
            {initialEmployeeId ? (
              <CommonButton variant="primary" onClick={() => onDone?.()}>Close</CommonButton>
            ) : (
              <CommonButton variant="secondary" onClick={reset}>Do another</CommonButton>
            )}
          </div>
        </div>
      )}

      {detailTarget && (
        <Modal
          title={detailTarget.kind === 'project' ? 'Project Details' : 'Quotation Details'}
          ariaLabel={detailTarget.kind === 'project' ? 'Project details' : 'Quotation details'}
          onClose={() => setDetailTarget(null)}
          size="wide"
          footer={<ModalOkButton onClick={() => setDetailTarget(null)}>Close</ModalOkButton>}
        >
          {detailLoading ? (
            <SkeletonDetail panels={1} pairs={6} withTopRow={false} />
          ) : detailError ? (
            <ErrorState message={detailError} onRetry={() => openDetail(detailTarget.kind, detailTarget.id)} />
          ) : detailTarget.kind === 'project' ? (
            <ProjectDetailFields project={detailData as ProjectRecord} />
          ) : (
            <QuotationDetailFields quotation={detailData as QuotationRecord} />
          )}
        </Modal>
      )}
    </>
  );

  if (embedded) return content;
  return (
    <AppShell title="Employee Exit" subtitle="Hand over a departing employee's open work — whatever their role.">
      {content}
    </AppShell>
  );
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className={exitStyles.detailRow}>
      <span className={exitStyles.detailLabel}>{label}</span>
      <span className={exitStyles.detailValue}>{value ?? '—'}</span>
    </div>
  );
}

function ProjectDetailFields({ project }: { project: ProjectRecord | null }) {
  if (!project) return null;
  return (
    <div>
      <DetailRow label="Client" value={project.client_name || '—'} />
      <DetailRow label="Company" value={project.company || '—'} />
      <DetailRow label="Phone" value={project.phone || '—'} />
      <DetailRow label="Email" value={project.email || '—'} />
      <DetailRow label="Address" value={project.address || '—'} />
      <DetailRow label="Stage" value={STAGE_LABEL[project.stage] || project.stage} />
      <DetailRow label="Status" value={project.status} />
      <DetailRow label="Priority" value={project.priority} />
      <DetailRow label="Sales Person" value={project.sales_person_name || project.sales_person || '—'} />
      <DetailRow label="Assigned Technical Person" value={project.assigned_technical_person_name || '—'} />
      <DetailRow label="Expected Closing" value={formatDate(project.expected_closing_date)} />
      <DetailRow label="Next Follow-up" value={formatDate(project.next_follow_up_date)} />
      <DetailRow label="Created" value={formatDate(project.created_at)} />
      {project.remarks && <DetailRow label="Remarks" value={project.remarks} />}
    </div>
  );
}

function QuotationDetailFields({ quotation }: { quotation: QuotationRecord | null }) {
  if (!quotation) return null;
  return (
    <div>
      <DetailRow label="Quotation No." value={quotation.quotation_number} />
      <DetailRow label="Client" value={quotation.client_name || '—'} />
      <DetailRow label="Company" value={quotation.client_company || '—'} />
      <DetailRow label="Phone" value={quotation.client_phone || '—'} />
      <DetailRow label="Email" value={quotation.client_email || '—'} />
      <DetailRow label="Status" value={quotation.status} />
      <DetailRow label="Domain" value={quotation.domain_summary || '—'} />
      <DetailRow label="Products" value={quotation.products_summary || '—'} />
      <DetailRow label="Subtotal" value={formatMoney(quotation.subtotal)} />
      <DetailRow label="Discount" value={formatMoney(quotation.discount_total)} />
      <DetailRow label="GST" value={formatMoney(quotation.gst_amount)} />
      <DetailRow label="Total" value={formatMoney(quotation.total)} />
      <DetailRow label="Validity (days)" value={quotation.validity_days} />
      <DetailRow label="Created" value={formatDate(quotation.created_at)} />
    </div>
  );
}
