'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Handshake, HelpCircle, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PartnerRecord, PartnerStatus } from '@/lib/types';
import { PROJECT_DEPARTMENTS, PROJECT_DEPARTMENT_LABEL } from '@/lib/projectDepartmentOptions';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import StateCitySelect from '@/components/ui/StateCitySelect';
import SearchInput from '@/components/ui/SearchInput';
import Dropdown, { inSelection } from '@/components/ui/Dropdown';
import PartnerGuideModal, { usePartnerGuideAutoShow } from '@/components/PartnerGuideModal';
import historyStyles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import pageStyles from './partnersPage.module.css';
import { fetchCached } from '@/lib/fetchCached';
import { SkeletonTable } from '@/components/ui/Skeleton';
import Select from '@/components/ui/Select';
import Table, { TableColumn } from '@/components/ui/Table';
import TablePager, { usePagination } from '@/components/ui/TablePager';
import StatTile from '@/components/ui/StatTile';
import FilterBar from '@/components/ui/FilterBar';
import Modal from '@/components/ui/Modal';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import pm from './partnerManagement.module.css';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import PartnerAnalyticsView from '@/components/PartnerAnalyticsView';
import { usePersistentFilter } from '@/lib/persistentFilter';

const STATUS_LABEL: Record<PartnerStatus, string> = {
  pending: 'Pending setup',
  active: 'Active',
  suspended: 'Suspended',
  inactive: 'Inactive'
};

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

function statusClass(status: PartnerStatus): string {
  if (status === 'active') return historyStyles.statusPillActive;
  if (status === 'pending') return pageStyles.statusPillPending;
  if (status === 'suspended') return pageStyles.statusPillSuspended;
  return historyStyles.statusPillInactive;
}

export default function PartnerManagementPage() {
  const router = useRouter();
  const [tab, setTab] = usePersistentFilter<'partners' | 'analytics'>('admin.partners.tab', 'partners');
  const [partners, setPartners] = useState<PartnerRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [q, setQ] = usePersistentFilter('admin.partners.search', '');
  const [statusFilter, setStatusFilter] = usePersistentFilter<PartnerStatus[]>('admin.partners.status', []);
  const [users, setUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [showForm, setShowForm] = useState(false);
  // Shows once per browser, and stays reachable afterwards from the link
  // below — same arrangement as TMS.
  const [autoShowGuide, dismissAutoGuide] = usePartnerGuideAutoShow('internal');
  const [showGuide, setShowGuide] = useState(false);

  const [form, setForm] = useState({
    company_name: '',
    contact_person: '',
    email: '',
    phone: '',
    city: '',
    state: '',
    gst_number: '',
    relationship_manager_id: '',
    departments: [] as string[]
  });

  // No synchronous setState here: the initial `status` already reads
  // "Loading...", and every re-load follows a user action that has already
  // repainted. Setting it at the top of this function would fire a cascading
  // render straight out of the mount effect below.
  async function load() {
    try {
      const response = await fetch('/api/admin/partners');
      if (!response.ok) throw new Error(String(response.status));
      const data: PartnerRecord[] = await response.json();
      setPartners(data);
      setStatus(data.length ? `${data.length} partner${data.length === 1 ? '' : 's'}.` : 'No partners yet. Add the first one above.');
    } catch {
      setStatus('Could not load partners. Refresh to try again.');
    }
  }

  useEffect(() => {
    load();
    fetchCached('/api/users/lite')
      .then(setUsers)
      .catch(() => setUsers([]));
  }, []);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return partners.filter((p) => {
      if (!inSelection(p.status, statusFilter)) return false;
      if (!needle) return true;
      return (
        p.company_name.toLowerCase().includes(needle) ||
        p.partner_code.toLowerCase().includes(needle) ||
        p.contact_person.toLowerCase().includes(needle) ||
        p.city.toLowerCase().includes(needle)
      );
    });
  }, [partners, q, statusFilter]);

  function toggleDepartment(key: string) {
    setForm((prev) => ({
      ...prev,
      departments: prev.departments.includes(key) ? prev.departments.filter((d) => d !== key) : [...prev.departments, key]
    }));
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const response = await fetch('/api/admin/partners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setCreateError(body?.error || 'Could not add partner.');
        return;
      }
      setForm({ company_name: '', contact_person: '', email: '', phone: '', city: '', state: '', gst_number: '', relationship_manager_id: '', departments: [] });
      setShowForm(false);
      await load();
    } catch {
      setCreateError('Could not reach the server.');
    } finally {
      setCreating(false);
    }
  }

  const counts = useMemo(() => {
    const by = { pending: 0, active: 0, suspended: 0, inactive: 0 } as Record<PartnerStatus, number>;
    for (const p of partners) by[p.status] = (by[p.status] ?? 0) + 1;
    return by;
  }, [partners]);
  const pager = usePagination(visible, 25);
  const loading = status === 'Loading...';
  const failed = status.startsWith('Could not');
  const pickStatus = (s: PartnerStatus) =>
    setStatusFilter((cur) => (cur.length === 1 && cur[0] === s ? [] : [s]));
  const closeForm = () => { setShowForm(false); setCreateError(''); };

  const columns: TableColumn<PartnerRecord>[] = [
    { key: 'code', header: 'Code', headerClassName: pm.cCode, cellClassName: pageStyles.codeCell, render: (p) => p.partner_code },
    {
      key: 'company',
      header: 'Company',
      headerClassName: pm.cCompany,
      render: (p) => (
        <div className={pm.person}>
          <span className={pm.avatar} aria-hidden="true">{initials(p.company_name)}</span>
          <span className={pm.twoLine}>
            <span className={pm.lineMain}>{p.company_name}</span>
            {p.email && <span className={pm.lineSub}>{p.email}</span>}
          </span>
        </div>
      )
    },
    {
      key: 'contact',
      header: 'Contact',
      headerClassName: pm.cContact,
      render: (p) => (
        <div className={pm.twoLine}>
          <span className={pm.lineMainPlain}>{p.contact_person || <span className={pm.muted}>—</span>}</span>
          {p.phone && <span className={pm.lineSub}>{p.phone}</span>}
        </div>
      )
    },
    { key: 'location', header: 'Location', headerClassName: pm.cLocation, cellClassName: pm.clip, render: (p) => [p.city, p.state].filter(Boolean).join(', ') || <span className={pm.muted}>—</span> },
    { key: 'rm', header: 'Relationship manager', headerClassName: pm.cRm, cellClassName: pm.clip, render: (p) => p.relationship_manager_name || <span className={pm.muted}>Not assigned</span> },
    {
      key: 'status',
      header: 'Status',
      headerClassName: pm.cStatus,
      render: (p) => <span className={`${historyStyles.statusPill} ${statusClass(p.status)}`}>{STATUS_LABEL[p.status]}</span>
    },
    {
      key: 'open',
      header: '',
      headerClassName: pm.cOpen,
      render: (p) => (
        <CommonButton variant="link" size="sm" href={`/admin/partners/${p.id}`} onClick={(e) => e.stopPropagation()}>
          Open
        </CommonButton>
      )
    }
  ];

  return (
    <AppShell fillPage title="Partner Management" subtitle="Sales › channel partners, distributors and dealers who collaborate with us through MatrixIQ.">
      {(autoShowGuide || showGuide) && (
        <PartnerGuideModal
          audience="internal"
          onClose={() => {
            dismissAutoGuide();
            setShowGuide(false);
          }}
        />
      )}

      {/* Tabs first; the guide sits on the right, highlighted. */}
      <div className={pm.tabRow}>
        <SegmentedToggle<'partners' | 'analytics'>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'partners', label: `Partners (${loading ? '…' : partners.length})` },
            { value: 'analytics', label: 'Analytics' }
          ]}
        />
        <button type="button" className={pm.guideBtn} onClick={() => setShowGuide(true)}>
          <HelpCircle size={16} aria-hidden="true" />
          How it works
        </button>
      </div>

      {tab === 'analytics' ? (
        <PartnerAnalyticsView embedded />
      ) : (
      <>
      <div className={pm.statRow}>
        <StatTile label="Total partners" value={loading ? '…' : partners.length} onClick={() => setStatusFilter([])} active={!statusFilter.length} />
        <StatTile label="Active" value={loading ? '…' : counts.active} tone="success" onClick={() => pickStatus('active')} active={statusFilter.length === 1 && statusFilter[0] === 'active'} />
        <StatTile label="Pending setup" value={loading ? '…' : counts.pending} tone={counts.pending ? 'warning' : 'default'} onClick={() => pickStatus('pending')} active={statusFilter.length === 1 && statusFilter[0] === 'pending'} />
        <StatTile label="Suspended" value={loading ? '…' : counts.suspended} tone={counts.suspended ? 'danger' : 'default'} onClick={() => pickStatus('suspended')} active={statusFilter.length === 1 && statusFilter[0] === 'suspended'} />
        <StatTile label="Inactive" value={loading ? '…' : counts.inactive} onClick={() => pickStatus('inactive')} active={statusFilter.length === 1 && statusFilter[0] === 'inactive'} />
      </div>

      <FilterBar>
        <SearchInput placeholder="Search by company, code, contact or city..." value={q} onChange={(v) => setQ(v)} />
        <Dropdown<PartnerStatus>
          multiple
          value={statusFilter}
          onChange={setStatusFilter}
          placeholder="All statuses"
          label="Status"
          options={(Object.keys(STATUS_LABEL) as PartnerStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
        />
        <span className={pm.grow} />
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>
          New partner
        </CommonButton>
      </FilterBar>

      {loading ? (
        <SkeletonTable rows={6} columns={7} />
      ) : failed ? (
        <ErrorState message={status} onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(p) => p.id}
            onRowClick={(p) => router.push(`/admin/partners/${p.id}`)}
            tableClassName={pm.fitTable}
            empty={
              <EmptyState
                icon={Handshake}
                title={partners.length ? 'No partners match this filter' : 'No partners yet'}
                message={partners.length ? 'Try a different search or status.' : 'Add your first channel partner to get started.'}
                action={!partners.length ? <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>New partner</CommonButton> : undefined}
              />
            }
          />
          <TablePager {...pager.props} noun="partners" />
        </>
      )}
      </>
      )}

      {showForm && (
        <Modal
          title="New partner"
          ariaLabel="Add a partner"
          size="wide"
          onClose={closeForm}
          dismissible={!creating}
          footer={
            <>
              <CommonButton variant="secondary" onClick={closeForm} disabled={creating}>Cancel</CommonButton>
              <CommonButton type="submit" form="partner-create-form" variant="primary" loading={creating} loadingLabel="Adding…">
                Add partner
              </CommonButton>
            </>
          }
        >
          <form id="partner-create-form" onSubmit={handleCreate} className={pm.formStack}>
            <p className={pm.note}>
              Creating a partner records the company only. Issue their login from the partner&apos;s own page — the account stays
              in <strong>Pending setup</strong> until you do, and partners can never register themselves.
            </p>
            {createError && <div className={historyStyles.loginError}>{createError}</div>}
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="companyName">Company name *</label>
                <input id="companyName" className={calcStyles.formControl} value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} required autoFocus />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="contactPerson">Contact person</label>
                <input id="contactPerson" className={calcStyles.formControl} value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="partnerEmail">Email</label>
                <input id="partnerEmail" type="email" className={calcStyles.formControl} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="partnerPhone">Phone</label>
                <input id="partnerPhone" className={calcStyles.formControl} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <StateCitySelect
                state={form.state}
                city={form.city}
                onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
                idPrefix="partner"
              />
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="partnerGst">GST number</label>
                <input id="partnerGst" className={calcStyles.formControl} value={form.gst_number} onChange={(e) => setForm({ ...form, gst_number: e.target.value })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="partnerRm">Relationship manager</label>
                <Select id="partnerRm" value={form.relationship_manager_id} onChange={(e) => setForm({ ...form, relationship_manager_id: e.target.value })}>
                  <option value="">Not assigned</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.name || u.username}</option>
                  ))}
                </Select>
              </div>
              <div className={calcStyles.field}>
                <span className={calcStyles.label}>Departments</span>
                <div className={pm.deptChips}>
                  {PROJECT_DEPARTMENTS.map((d) => (
                    <label key={d} className={`${pm.deptChip} ${form.departments.includes(d) ? pm.deptChipOn : ''}`}>
                      <input type="checkbox" checked={form.departments.includes(d)} onChange={() => toggleDepartment(d)} />
                      {PROJECT_DEPARTMENT_LABEL[d]}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
