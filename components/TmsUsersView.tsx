'use client';

import { FormEvent, useCallback, ReactNode, useEffect, useMemo, useState } from 'react';
import { useUsernameSuggestion } from '@/lib/useUsernameSuggestion';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { Plus, Power, Trash2, User as UserIcon } from 'lucide-react';
import { PublicUser, UserRole } from '@/lib/types';
import { TMS_DEPARTMENTS, TMS_ROLE_KEYS } from '@/lib/tmsConstants';
import { TMS_ROLE_LABEL } from '@/lib/tmsLabels';
import AppShell from './AppShell';
import tu from './tmsUsers.module.css';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Modal from './ui/Modal';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import RowActions from './ui/RowActions';
import TablePager, { usePagination } from './ui/TablePager';
import CommonButton from './ui/CommonButton';
import Table, { TableColumn } from './ui/Table';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';

const EMPTY_FORM = {
  username: '',
  password: '',
  name: '',
  phone: '',
  email: '',
  employeeId: '',
  designation: '',
  location: '',
  role: 'engineer',
  department: 'Robotics'
};

interface TmsUsersViewProps {
  currentUser: { username: string; role: UserRole };
  /** Renders without its own AppShell/Sidebar — for hosting inside a tabbed
      parent page (see components/TmsTeamView.tsx) instead of as its own route. */
  embedded?: boolean;
  /** Tab switcher from the parent page, shown left of this tab's buttons. */
  tabs?: ReactNode;
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export default function TmsUsersView({ currentUser, embedded, tabs }: TmsUsersViewProps) {
  // What the server refuses (lib/tmsUserRules.ts), as far as this screen can tell.
  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'superadmin';
  const locked = (u: PublicUser) =>
    !isAdmin && (u.username === currentUser.username || !(TMS_ROLE_KEYS as readonly string[]).includes(u.role) || u.role === 'technical-manager');
  const toast = useToast();
  const confirm = useConfirm();
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState('Loading...');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const setSuggestedUsername = useCallback((username: string) => setForm((f) => ({ ...f, username })), []);
  useUsernameSuggestion(form.name, form.username, setSuggestedUsername);
  const [creating, setCreating] = useState(false);

  async function load() {
    setStatus('Loading...');
    setLoading(true);
    setLoadFailed(false);
    try {
      const response = await fetch('/api/tms/users');
      if (!response.ok) throw new Error(String(response.status));
      const data: PublicUser[] = await response.json();
      setUsers(data);
      setStatus(`${data.length} technical team member${data.length === 1 ? '' : 's'}.`);
    } catch {
      setStatus('Could not reach the TMS API. Try refreshing.');
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.username.trim() || !form.password || !form.name.trim()) {
      toast.error('Username, password, and name are required.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/tms/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
      toast.success('Technical user created.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this user.');
    } finally {
      setCreating(false);
    }
  }

  async function toggleStatus(u: PublicUser) {
    const next = u.status === 'active' ? 'inactive' : 'active';
    if (next === 'inactive' && !(await confirm({ message: `Deactivate ${u.name}? They will no longer be able to log in.`, danger: true }))) return;
    try {
      const response = await fetch(`/api/tms/users/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not update this user.');
        return;
      }
      await load();
    } catch {
      toast.error('Could not update this user.');
    }
  }

  // Removing a team member who has already been deactivated/exited. Soft
  // delete (db/models/user.js is paranoid), so their past tasks, projects
  // and audit history keep their references — they just stop appearing in
  // lists and assignee pickers, which is the whole point of doing it.
  async function deleteMember(u: PublicUser) {
    const ok = await confirm({
      message: `Delete ${u.name || u.username}? They will be removed from every list and assignee picker. Their past tasks, projects and history stay intact, and this is not reversible from the app.`,
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    try {
      const response = await fetch(`/api/employee-exit/${u.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        // The server owns these rules, so its wording is surfaced as-is —
        // "still has N open item(s)" is the message a manager needs to act
        // on, and paraphrasing it here would only go stale.
        toast.error(body?.error || 'Could not delete this member.');
        return;
      }
      toast.success(`${u.name || u.username} was deleted.`);
      await load();
    } catch {
      toast.error('Could not reach the server.');
    }
  }

  async function changeRole(u: PublicUser, role: string) {
    try {
      const response = await fetch(`/api/tms/users/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not update this user\'s role.');
        return;
      }
      await load();
    } catch {
      toast.error('Could not update this user\'s role.');
    }
  }

  const [search, setSearch] = usePersistentFilter('tms.users.search', '');
  const [fDept, setFDept] = usePersistentFilter<string[]>('tms.users.department', []);
  const [fRole, setFRole] = usePersistentFilter<string[]>('tms.users.role', []);
  const [quick, setQuick] = usePersistentFilter<'all' | 'active' | 'inactive' | 'leads'>('tms.users.quick', 'all');

  const counts = useMemo(() => ({
    all: users.length,
    active: users.filter((u) => u.status === 'active').length,
    inactive: users.filter((u) => u.status !== 'active').length,
    leads: users.filter((u) => u.role === 'technical-manager' || u.role === 'team-lead').length
  }), [users]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return users
      .filter((u) => (quick === 'active' ? u.status === 'active' : quick === 'inactive' ? u.status !== 'active' : quick === 'leads' ? u.role === 'technical-manager' || u.role === 'team-lead' : true))
      .filter((u) => !fDept.length || fDept.includes(u.department))
      .filter((u) => !fRole.length || fRole.includes(u.role))
      .filter((u) => !needle || [u.name, u.username, u.email, u.department, u.designation].some((v) => (v || '').toLowerCase().includes(needle)))
      .sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active') || (a.name || '').localeCompare(b.name || ''));
  }, [users, search, fDept, fRole, quick]);

  const pager = usePagination(visible, 25);
  const firstLoad = loading && users.length === 0;
  const v = (n: number) => (firstLoad ? '…' : n);
  const pick = (k: typeof quick) => setQuick((cur) => (cur === k && k !== 'all' ? 'all' : k));
  const filtersActive = !!(search || fDept.length || fRole.length || quick !== 'all');

  function closeForm() {
    if (creating) return;
    setShowForm(false);
  }

  const columns: TableColumn<PublicUser>[] = [
    {
      key: 'name',
      header: 'Member',
      headerClassName: tu.cName,
      render: (u) => (
        <div className={tu.person}>
          <span className={`${tu.avatar} ${u.status !== 'active' ? tu.avatarOff : ''}`} aria-hidden="true">{initialsOf(u.name || u.username)}</span>
          <span className={tu.twoLine}>
            <span className={tu.title} title={u.name}>{u.name || '—'}</span>
            <span className={tu.sub}>@{u.username}{u.designation ? ` · ${u.designation}` : ''}</span>
          </span>
        </div>
      )
    },
    { key: 'department', header: 'Department', headerClassName: tu.cDept, render: (u) => <span className={tu.dept}>{u.department || '—'}</span> },
    {
      key: 'contact',
      header: 'Contact',
      headerClassName: tu.cContact,
      render: (u) => (
        <div className={tu.twoLine}>
          <span className={tu.clip} title={u.email}>{u.email || <span className={tu.muted}>—</span>}</span>
          {u.phone && <span className={tu.sub}>{u.phone}</span>}
        </div>
      )
    },
    {
      key: 'role',
      header: 'Role',
      headerClassName: tu.cRole,
      render: (u) => (
        <Select auto value={u.role} disabled={locked(u)} onChange={(e) => changeRole(u, e.target.value)} aria-label={`Role for ${u.name || u.username}`}>
          {TMS_ROLE_KEYS.map((r) => (
            <option key={r} value={r}>{TMS_ROLE_LABEL[r]}</option>
          ))}
        </Select>
      )
    },
    {
      key: 'status',
      header: 'Status',
      headerClassName: tu.cStatus,
      render: (u) => <span className={`${tu.pill} ${u.status === 'active' ? tu.pillOn : tu.pillOff}`}>{u.status === 'active' ? 'Active' : 'Inactive'}</span>
    },
    {
      key: 'actions',
      header: '',
      headerClassName: tu.cActions,
      render: (u) => (
        <RowActions
          label={`Actions for ${u.name || u.username}`}
          maxInline={1}
          actions={[
            { key: 'toggle', label: u.status === 'active' ? 'Deactivate' : 'Activate', icon: <Power />, hidden: locked(u), onClick: () => toggleStatus(u), destructive: u.status === 'active' },
            // Only once inactive: deleting an active member would strand their
            // open work. The route refuses it anyway.
            { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, hidden: u.status === 'active', onClick: () => deleteMember(u) }
          ]}
        />
      )
    }
  ];

  const content = (
    <>
      <div className={tu.tabRow}>
        {tabs}
        <span className={tu.grow} />
        <RefreshButton onRefresh={load} loading={loading} label="Refresh team" />
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>New User</CommonButton>
      </div>

      <div className={tu.statRow}>
        <StatTile label="Team members" value={v(counts.all)} onClick={() => pick('all')} active={quick === 'all'} />
        <StatTile label="Active" value={v(counts.active)} tone="success" onClick={() => pick('active')} active={quick === 'active'} />
        <StatTile label="Inactive" value={v(counts.inactive)} tone={counts.inactive ? 'warning' : 'default'} onClick={() => pick('inactive')} active={quick === 'inactive'} />
        <StatTile label="Managers & leads" value={v(counts.leads)} tone="info" onClick={() => pick('leads')} active={quick === 'leads'} />
      </div>

      <FilterBar>
        <SearchInput placeholder="Search name, username, email or designation…" value={search} onChange={(val) => setSearch(val)} />
        <Dropdown multiple value={fDept} onChange={setFDept} placeholder="All departments" label="Department" options={TMS_DEPARTMENTS.map((d) => ({ value: d, label: d }))} />
        <Dropdown multiple value={fRole} onChange={setFRole} placeholder="All roles" label="Role" options={TMS_ROLE_KEYS.map((r) => ({ value: r, label: TMS_ROLE_LABEL[r] }))} />
        <ClearFiltersButton visible={filtersActive} onClear={() => { setSearch(''); setFDept([]); setFRole([]); setQuick('all'); }} />
      </FilterBar>

      {firstLoad ? (
        <SkeletonTable rows={6} columns={columns.length} />
      ) : loadFailed ? (
        <ErrorState message="Could not load TMS users — check your connection and try again." onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(u) => u.id}
            tableClassName={tu.fitTable}
            rowClassName={(u) => (u.status !== 'active' ? tu.rowOff : undefined)}
            empty={
              <EmptyState
                icon={UserIcon}
                title={users.length === 0 ? 'No technical users yet' : 'No members match'}
                message={users.length === 0 ? 'Create your first Technical Manager, Team Lead, Engineer, or Technician account.' : 'Try another tile or clear the filters.'}
              />
            }
          />
          <TablePager {...pager.props} noun="members" />
        </>
      )}

      {showForm && (
        <Modal
          title="New technical user"
          ariaLabel="Create a technical user"
          size="wide"
          onClose={closeForm}
          dismissible={!creating}
          footer={
            <>
              <CommonButton variant="secondary" onClick={closeForm} disabled={creating}>Cancel</CommonButton>
              <CommonButton type="submit" form="tms-user-form" variant="primary" leadingIcon={<Plus />} loading={creating} loadingLabel="Creating…">Create user</CommonButton>
            </>
          }
        >
          <form id="tms-user-form" onSubmit={handleCreate}>
            <FieldRow>
              <Field label="Name *">
                <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required autoFocus />
              </Field>
              <Field label="Username *">
                <Input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} required />
              </Field>
              <Field label="Password *">
                <Input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Department">
                <Select value={form.department} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}>
                  {TMS_DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Role">
                <Select value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
                  {TMS_ROLE_KEYS.map((r) => (
                    <option key={r} value={r}>{TMS_ROLE_LABEL[r]}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Designation">
                <Input value={form.designation} onChange={(e) => setForm((f) => ({ ...f, designation: e.target.value }))} />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Email">
                <Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
              </Field>
              <Field label="Phone">
                <Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </Field>
              <Field label="Employee ID">
                <Input value={form.employeeId} onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))} />
              </Field>
            </FieldRow>
          </form>
        </Modal>
      )}
    </>
  );

  if (embedded) return content;
  return (
    <AppShell fillPage title="TMS Users" subtitle="Manage technical team accounts, department, role, and access.">
      {content}
    </AppShell>
  );
}
