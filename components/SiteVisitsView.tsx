'use client';

import { FormEvent, Suspense, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { useSearchParams } from 'next/navigation';
import { MapPin, Eye, FilePlus2, Plus, Trash2 } from 'lucide-react';
import { SiteVisitRecord, UserRole, VisitStage } from '@/lib/types';
import { useOrgPicklists } from './ui/useOrgPicklists';
import { DOMAIN_DISPLAY_NAME } from '@/lib/domainLabels';
import { isReminderDue, STAGE_LABEL, STAGE_HINT } from '@/lib/siteVisitReminder';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import SegmentedToggle from './ui/SegmentedToggle';
import TeamCheckboxes from './TeamCheckboxes';
import SiteVisitWizard, { SiteVisitWizardForm } from './SiteVisitWizard';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { SkeletonTable } from './ui/Skeleton';
import { fetchList, lastList } from '@/lib/listMemory';
import Modal, { ModalOkButton } from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import styles from './siteVisitsView.module.css';
import { todayDateInputValue } from '@/lib/dateHelpers';
import RowActions from './ui/RowActions';
import { RefreshButton } from './ui/ListControls';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import Select from './ui/Select';

interface SiteVisitsViewProps {
  currentUser: { username: string; role: UserRole; isPrivileged: boolean };
}

const EMPTY_UPDATE_FORM = { teamTechnical: [] as string[], teamSales: [] as string[], projectDetails: '', ongoingActivities: '', remarks: '', updatedOn: '' };

// Today has to be computed per form, not once per module: this screen stays
// open for hours and a date baked in at import would quietly start logging
// updates against yesterday — which is the bug being fixed, not a new one.
function emptyUpdateForm(): typeof EMPTY_UPDATE_FORM {
  return { ...EMPTY_UPDATE_FORM, updatedOn: todayDateInputValue() };
}

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

function StagePicker({ value, onChange }: { value: VisitStage | ''; onChange: (v: VisitStage) => void }) {
  const stages: VisitStage[] = ['hot', 'warm', 'cold'];
  return (
    <div className={calcStyles.field}>
      <label className={calcStyles.label}>Stage of the client</label>
      <div className={historyStyles.stageOptions}>
        {stages.map((s) => (
          <div
            key={s}
            className={`${historyStyles.stageOption} ${value === s ? historyStyles.stageOptionActive : ''}`}
            onClick={() => onChange(s)}
          >
            <strong>{STAGE_LABEL[s]}</strong>
            <span>{STAGE_HINT[s]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SiteVisitDetail({
  visit,
  onPatch,
  onAddUpdate,
  onClose
}: {
  visit: SiteVisitRecord;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onAddUpdate: (id: string, entry: typeof EMPTY_UPDATE_FORM) => Promise<void>;
  onClose: () => void;
}) {
  const toast = useToast();
  const { technicalTeam, salesTeam } = useOrgPicklists();
  const [actionPlan, setActionPlan] = useState(visit.action_plan);
  const [reminderDate, setReminderDate] = useState(visit.reminder_date);
  const [stage, setStage] = useState(visit.stage);
  const [status, setStatus] = useState(visit.status);
  const [remarks, setRemarks] = useState(visit.remarks);
  const [busy, setBusy] = useState(false);
  const [updateForm, setUpdateForm] = useState(emptyUpdateForm);
  const [addingUpdate, setAddingUpdate] = useState(false);

  async function handleSaveDetails() {
    setBusy(true);
    try {
      await onPatch(visit.id, { actionPlan, reminderDate, stage, status, remarks });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddUpdate(e: FormEvent) {
    e.preventDefault();
    if (!updateForm.projectDetails.trim() && !updateForm.ongoingActivities.trim()) {
      toast.error('Add project details or ongoing activities.');
      return;
    }
    setAddingUpdate(true);
    try {
      await onAddUpdate(visit.id, updateForm);
      setUpdateForm(emptyUpdateForm());
    } finally {
      setAddingUpdate(false);
    }
  }

  const team = [...visit.team_technical, ...visit.team_sales];
  const updates = visit.updates.slice().reverse();

  return (
    // No .detailPanel wrapper and no title/Close of its own: this renders
    // inside a Modal, which supplies the card, the heading and the dismiss
    // affordance. Two columns: what the visit was on the left, what to do
    // with it on the right.
    <div className={styles.detailGrid}>
      <div className={styles.detailCol}>
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <span className={`${styles.pill} ${visit.status === 'open' ? styles.pillOpen : styles.pillClosed}`}>
              {visit.status === 'open' ? 'Open' : 'Closed'}
            </span>
            {visit.stage && <span className={historyStyles.stageBadge}>{STAGE_LABEL[visit.stage]}</span>}
            {isReminderDue(visit) && <span className={historyStyles.reminderBadge}>Reminder due</span>}
          </div>
          <dl className={styles.facts}>
            <div><dt>Visited</dt><dd>{formatDate(visit.visit_date)}</dd></div>
            <div><dt>Logged by</dt><dd>{visit.created_by}</dd></div>
            <div><dt>Contact</dt><dd>{visit.contact_person || '—'}</dd></div>
            <div><dt>Category</dt><dd>{visit.category ? DOMAIN_DISPLAY_NAME[visit.category] : '—'}</dd></div>
            <div><dt>Phone</dt><dd>{visit.client_phone || '—'}</dd></div>
            <div><dt>Email</dt><dd className={styles.wrapAny}>{visit.client_email || '—'}</dd></div>
            <div><dt>Location</dt><dd>{visit.location || '—'}</dd></div>
            <div>
              <dt>Project</dt>
              <dd>{visit.project_id ? <Link href={`/projects/${visit.project_id}`}>Open project</Link> : '—'}</dd>
            </div>
          </dl>
          {visit.purpose && (
            <div className={styles.block}>
              <span className={styles.blockLabel}>Purpose</span>
              <p className={styles.blockText}>{visit.purpose}</p>
            </div>
          )}
          {visit.visit_details && (
            <div className={styles.block}>
              <span className={styles.blockLabel}>Visit details</span>
              <p className={styles.blockText}>{visit.visit_details}</p>
            </div>
          )}
          <div className={styles.block}>
            <span className={styles.blockLabel}>Team on registration visit</span>
            {team.length ? (
              <div className={styles.chips}>{team.map((name) => <span key={name} className={styles.chip}>{name}</span>)}</div>
            ) : (
              <p className={styles.blockText}>—</p>
            )}
          </div>
          {visit.image_urls.length > 0 && (
            <div className={historyStyles.imageStrip}>
              {visit.image_urls.map((url) => (
                // eslint-disable-next-line @next/next/no-img-element
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  <img src={url} alt="Site visit" />
                </a>
              ))}
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.cardTitleRow}>
            <h3 className={styles.cardTitle}>Project updates</h3>
            <span className={styles.count}>{visit.updates.length}</span>
          </div>
          {updates.length === 0 ? (
            <p className={styles.empty}>No updates logged yet.</p>
          ) : (
            <ol className={styles.timeline}>
              {updates.map((u) => {
                const uTeam = [...u.team_technical, ...u.team_sales];
                return (
                  <li key={u.id} className={styles.timelineItem}>
                    <span className={styles.timelineDot} aria-hidden="true" />
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineMeta}>
                        {formatDateTime(u.updated_at)} · {u.updated_by}
                        {uTeam.length > 0 ? ` · Team: ${uTeam.join(', ')}` : ''}
                      </div>
                      {u.project_details && <p className={styles.timelineText}><strong>Project details:</strong> {u.project_details}</p>}
                      {u.ongoing_activities && <p className={styles.timelineText}><strong>Ongoing activities:</strong> {u.ongoing_activities}</p>}
                      {u.remarks && <p className={styles.timelineText}><strong>Remark:</strong> {u.remarks}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      <div className={styles.detailCol}>
        <section className={styles.card}>
          <h3 className={styles.cardTitle}>Manage visit</h3>
          <StagePicker value={stage} onChange={setStage} />
          <div className={styles.formRow}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Status</label>
              <Select value={status} onChange={(e) => setStatus(e.target.value as SiteVisitRecord['status'])}>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </Select>
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Reminder date</label>
              <input type="date" className={calcStyles.formControl} min={todayDateInputValue()} value={reminderDate} onChange={(e) => setReminderDate(e.target.value)} />
            </div>
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label}>Action plan</label>
            <textarea className={calcStyles.formControl} rows={2} value={actionPlan} onChange={(e) => setActionPlan(e.target.value)} />
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label}>Remarks (optional)</label>
            <textarea className={calcStyles.formControl} rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          <div className={styles.cardActions}>
            <CommonButton variant="primary" loading={busy} loadingLabel="Saving…" onClick={handleSaveDetails}>
              Save details
            </CommonButton>
          </div>
        </section>

        <section className={styles.card}>
          <h3 className={styles.cardTitle}>Log an update</h3>
          <form onSubmit={handleAddUpdate} className={styles.formStack}>
            <TeamCheckboxes
              label="Technical team involved"
              options={technicalTeam}
              selected={updateForm.teamTechnical}
              onChange={(next) => setUpdateForm((f) => ({ ...f, teamTechnical: next }))}
            />
            <TeamCheckboxes
              label="Sales team involved"
              options={salesTeam}
              selected={updateForm.teamSales}
              onChange={(next) => setUpdateForm((f) => ({ ...f, teamSales: next }))}
            />
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Project details</label>
              <textarea
                className={calcStyles.formControl}
                rows={2}
                value={updateForm.projectDetails}
                onChange={(e) => setUpdateForm((f) => ({ ...f, projectDetails: e.target.value }))}
              />
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Ongoing activities</label>
              <textarea
                className={calcStyles.formControl}
                rows={2}
                value={updateForm.ongoingActivities}
                onChange={(e) => setUpdateForm((f) => ({ ...f, ongoingActivities: e.target.value }))}
              />
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Remarks (optional)</label>
              <textarea
                className={calcStyles.formControl}
                rows={2}
                value={updateForm.remarks}
                onChange={(e) => setUpdateForm((f) => ({ ...f, remarks: e.target.value }))}
              />
            </div>
            {/* Editable, because an update is routinely written up a day or
                two after the visit it describes. Defaults to today, and
                cannot be set in the future. */}
            <div className={styles.formRow}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="sv-update-date">Date of update</label>
                <input
                  id="sv-update-date"
                  type="date"
                  className={calcStyles.formControl}
                  value={updateForm.updatedOn}
                  max={todayDateInputValue()}
                  onChange={(e) => setUpdateForm((f) => ({ ...f, updatedOn: e.target.value }))}
                />
              </div>
              <div className={styles.cardActionsEnd}>
                <CommonButton type="submit" variant="primary" loading={addingUpdate} loadingLabel="Saving…">
                  Add update
                </CommonButton>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}

function SiteVisitsContent({ currentUser }: SiteVisitsViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const searchParams = useSearchParams();
  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const isPrivileged = currentUser.isPrivileged;
  const [visits, setVisits] = useState<SiteVisitRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // Visits already on screen stay there while they are asked for again.
  const waiting = loading && visits.length === 0;
  const [creating, setCreating] = useState(false);
  // Opens on the Visits list; a ?projectId= prefill link opens the register form.
  const [mode, setMode] = useState<'register' | 'update'>(searchParams.get('projectId') && searchParams.get('focus') !== 'open' ? 'register' : 'update');
  // ?focus=open (the Dashboard's "open visits" link) lands on Visits, filtered to Open.
  const openOnly = searchParams.get('focus') === 'open';
  const [openId, setOpenId] = useState<string | null>(null);
  const prefillProjectId = searchParams.get('projectId') || '';

  async function load() {
    setStatus('Loading...');
    setLoading(true);
    setLoadFailed(false);
    const last = lastList<SiteVisitRecord[]>('/api/site-visits');
    if (last) setVisits(last);
    try {
      const data = await fetchList<SiteVisitRecord[]>('/api/site-visits');
      setVisits(data);
      setStatus(data.length ? `${data.length} visit${data.length === 1 ? '' : 's'} found.` : '');
    } catch {
      setStatus('Could not reach the site visits API. Try refreshing.');
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openVisit = useMemo(() => visits.find((v) => v.id === openId) || null, [visits, openId]);

  async function handleWizardSubmit(wizardForm: SiteVisitWizardForm): Promise<SiteVisitRecord | null> {
    setCreating(true);
    try {
      const response = await fetch('/api/site-visits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wizardForm)
      });
      if (!response.ok) throw new Error(String(response.status));
      const created: SiteVisitRecord = await response.json();
      await load();
      return created;
    } catch {
      toast.error('Could not save this site visit. Please try again.');
      return null;
    } finally {
      setCreating(false);
    }
  }

  async function handlePatch(id: string, patch: Record<string, unknown>) {
    try {
      const response = await fetch(`/api/site-visits/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (!response.ok) throw new Error(String(response.status));
      await load();
    } catch {
      toast.error('Could not save this update. Please try again.');
    }
  }

  async function handleAddUpdate(id: string, entry: typeof EMPTY_UPDATE_FORM) {
    await handlePatch(id, { action: 'addUpdate', ...entry });
  }

  async function handleDelete(id: string) {
    if (!(await confirm({ message: 'Delete this site visit report? This cannot be undone.', danger: true }))) return;
    try {
      const response = await fetch(`/api/site-visits/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(String(response.status));
      setVisits((prev) => prev.filter((v) => v.id !== id));
      if (openId === id) setOpenId(null);
    } catch {
      toast.error('Could not delete this site visit.');
    }
  }

  // ---- List: tiles, filters, newest visit first, paged ----
  const [search, setSearch] = usePersistentFilter('siteVisits.list.search', '');
  const [statusFilter, setStatusFilter] = usePersistentFilter<'all' | 'open' | 'closed' | 'reminder'>('siteVisits.list.status', openOnly ? 'open' : 'all');
  const [categoryFilter, setCategoryFilter] = usePersistentFilter<string[]>('siteVisits.list.category', []);
  const [stageFilter, setStageFilter] = usePersistentFilter<string[]>('siteVisits.list.stage', []);
  const [loggedByFilter, setLoggedByFilter] = usePersistentFilter<string[]>('siteVisits.list.loggedBy', []);

  const counts = useMemo(
    () => ({
      total: visits.length,
      open: visits.filter((v) => v.status === 'open').length,
      closed: visits.filter((v) => v.status !== 'open').length,
      reminder: visits.filter((v) => isReminderDue(v)).length
    }),
    [visits]
  );

  const categoryOptions = useMemo(
    () => [...new Set(visits.map((v) => v.category).filter(Boolean))].map((c) => ({ value: c as string, label: DOMAIN_DISPLAY_NAME[c as keyof typeof DOMAIN_DISPLAY_NAME] || (c as string) })),
    [visits]
  );
  const stageOptions = useMemo(
    () => [...new Set(visits.map((v) => v.stage).filter(Boolean))].map((s) => ({ value: s as string, label: STAGE_LABEL[s as VisitStage] || (s as string) })),
    [visits]
  );
  const loggedByOptions = useMemo(
    () => [...new Set(visits.map((v) => v.created_by).filter(Boolean))].sort().map((u) => ({ value: u, label: u })),
    [visits]
  );

  const shownVisits = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visits
      .filter((v) =>
        statusFilter === 'open' ? v.status === 'open' : statusFilter === 'closed' ? v.status !== 'open' : statusFilter === 'reminder' ? isReminderDue(v) : true
      )
      .filter((v) => !categoryFilter.length || categoryFilter.includes(v.category as string))
      .filter((v) => !stageFilter.length || stageFilter.includes(v.stage as string))
      .filter((v) => !loggedByFilter.length || loggedByFilter.includes(v.created_by))
      .filter((v) => !q || `${v.company_name} ${v.contact_person || ''} ${v.created_by}`.toLowerCase().includes(q))
      .sort((a, b) => (b.visit_date || '').localeCompare(a.visit_date || ''));
  }, [visits, search, statusFilter, categoryFilter, stageFilter, loggedByFilter]);

  const pager = usePagination(shownVisits, 25);

  const columns: TableColumn<SiteVisitRecord>[] = [
    {
      key: 'date',
      header: 'Visit date',
      render: (v) => <span className={styles.dateCell}>{formatDate(v.visit_date)}</span>
    },
    {
      key: 'company',
      header: 'Company',
      render: (v) => (
        <div className={styles.twoLine}>
          <span className={styles.lineMain}>{v.company_name}</span>
          {v.contact_person && <span className={styles.lineSub}>{v.contact_person}</span>}
        </div>
      )
    },
    { key: 'category', header: 'Category', render: (v) => (v.category ? DOMAIN_DISPLAY_NAME[v.category] : <span className={styles.muted}>—</span>) },
    { key: 'stage', header: 'Stage', render: (v) => (v.stage ? <span className={historyStyles.stageBadge}>{STAGE_LABEL[v.stage]}</span> : <span className={styles.muted}>—</span>) },
    {
      key: 'status',
      header: 'Status',
      render: (v) => <span className={`${styles.pill} ${v.status === 'open' ? styles.pillOpen : styles.pillClosed}`}>{v.status === 'open' ? 'Open' : 'Closed'}</span>
    },
    {
      key: 'reminder',
      header: 'Reminder',
      render: (v) => (isReminderDue(v) ? <span className={historyStyles.reminderBadge}>Reminder due</span> : <span className={styles.muted}>—</span>)
    },
    { key: 'loggedBy', header: 'Logged by', render: (v) => v.created_by },
    {
      key: 'actions',
      header: '',
      render: (v) => (
        <RowActions
          label="Site visit actions"
          actions={[
            { key: 'open', label: 'View / Edit', icon: <Eye />, onClick: () => setOpenId(v.id) },
            { key: 'quote', label: 'Create Quotation', icon: <FilePlus2 />, href: `/quotation${v.project_id ? `?projectId=${v.project_id}` : ''}` },
            { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, hidden: !isPrivileged, onClick: () => handleDelete(v.id) }
          ]}
        />
      )
    }
  ];

  const toggleStatus = (next: 'open' | 'closed' | 'reminder') => setStatusFilter((cur) => (cur === next ? 'all' : next));

  return (
    <AppShell fillPage={mode === 'update'} title="Site Visit Reports" subtitle="Register a visit, then keep logging project updates over time.">
        <div className={styles.tabRow}>
          <SegmentedToggle<'register' | 'update'>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'update', label: `Visits (${visits.length})` },
              { value: 'register', label: 'Register new visit' }
            ]}
          />
        </div>

        {mode === 'register' && (
          <SiteVisitWizard visits={visits} prefillProjectId={prefillProjectId} creating={creating} onSubmit={handleWizardSubmit} />
        )}

        {mode === 'update' && (
          <>
            <div className={styles.statRow}>
              <StatTile label="Total visits" value={waiting ? '…' : counts.total} onClick={() => setStatusFilter('all')} active={statusFilter === 'all'} />
              <StatTile label="Open" value={waiting ? '…' : counts.open} tone="info" onClick={() => toggleStatus('open')} active={statusFilter === 'open'} />
              <StatTile label="Closed" value={waiting ? '…' : counts.closed} tone="success" onClick={() => toggleStatus('closed')} active={statusFilter === 'closed'} />
              <StatTile label="Reminders due" value={waiting ? '…' : counts.reminder} tone={counts.reminder ? 'danger' : 'default'} onClick={() => toggleStatus('reminder')} active={statusFilter === 'reminder'} />
            </div>

            <FilterBar>
              <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search company, contact, logged by…" />
              {categoryOptions.length > 1 && (
                <Dropdown multiselect value={categoryFilter} onChange={setCategoryFilter} options={categoryOptions} placeholder="All categories" label="Category" />
              )}
              {stageOptions.length > 1 && (
                <Dropdown multiselect value={stageFilter} onChange={setStageFilter} options={stageOptions} placeholder="All stages" label="Stage" />
              )}
              {isPrivileged && loggedByOptions.length > 1 && (
                <Dropdown multiselect value={loggedByFilter} onChange={setLoggedByFilter} options={loggedByOptions} placeholder="Everyone" label="Logged by" />
              )}
              <RefreshButton onRefresh={load} loading={loading} label="Refresh site visits" pushRight />
              <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setMode('register')}>
                Register visit
              </CommonButton>
            </FilterBar>

            {waiting ? (
              <SkeletonTable rows={8} columns={8} />
            ) : loadFailed ? (
              <ErrorState message="Could not load site visits — check your connection and try again." onRetry={load} />
            ) : (
              <>
                <Table
                  columns={columns}
                  rows={pager.rows}
                  rowKey={(v) => v.id}
                  onRowClick={(v) => setOpenId(v.id)}
                  rowClassName={(v) => (isReminderDue(v) ? styles.rowReminder : undefined)}
                  empty={
                    <EmptyState
                      icon={MapPin}
                      title={visits.length === 0 ? 'No site visits recorded yet' : 'No site visits match your filters'}
                      message={visits.length === 0 ? 'Register a visit to start tracking it here.' : 'Try clearing a filter.'}
                      action={visits.length === 0 ? <CommonButton variant="primary" onClick={() => setMode('register')}>Register a Visit</CommonButton> : undefined}
                    />
                  }
                />
                <TablePager {...pager.props} noun="visits" />
              </>
            )}
          </>
        )}

        {/* A dialog rather than a panel appended after the table: the panel
            rendered below every row in the list, so opening a visit left the
            detail off-screen and the person had to scroll past the whole
            table to reach what they had just clicked.

            The explicit footer is not decoration: Modal, unlike Drawer, renders
            no close button of its own, and moving the detail in here removed
            the panel's own Close — which left Escape and overlay-click as the
            only way out, discoverable by nobody. */}
        {openVisit && (
          <Modal
            title={openVisit.company_name}
            ariaLabel={`Site visit — ${openVisit.company_name}`}
            size="wide"
            onClose={() => setOpenId(null)}
            footer={<ModalOkButton onClick={() => setOpenId(null)}>Done</ModalOkButton>}
          >
            <SiteVisitDetail
              visit={openVisit}
              onPatch={handlePatch}
              onAddUpdate={handleAddUpdate}
              onClose={() => setOpenId(null)}
            />
          </Modal>
        )}
    </AppShell>
  );
}

export default function SiteVisitsView({ currentUser }: SiteVisitsViewProps) {
  return (
    <Suspense
      fallback={
        <AppShell title="Site Visit Reports" subtitle="Register a visit, then keep logging project updates over time.">
          {null}
        </AppShell>
      }
    >
      <SiteVisitsContent currentUser={currentUser} />
    </Suspense>
  );
}
