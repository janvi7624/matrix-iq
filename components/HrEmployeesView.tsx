'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useUsernameSuggestion } from '@/lib/useUsernameSuggestion';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { Mail, Pencil, Phone, UserPlus, Users } from 'lucide-react';
import { DepartmentRecord } from '@/lib/types';
import AppShell from './AppShell';
import h from './hrEmployees.module.css';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import TablePager, { usePagination } from './ui/TablePager';
import Dropdown, { inSelection } from './ui/Dropdown';
import { SkeletonPage } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Table, { TableColumn } from './ui/Table';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import SubmitButton from './ui/SubmitButton';
import ToolbarButton from './ui/ToolbarButton';
import Modal from './ui/Modal';
import { useToast } from './ui/ToastProvider';
import { fetchCached, invalidatePeopleCaches } from '@/lib/fetchCached';

interface Employee {
  id: string;
  username: string;
  name: string;
  designation: string;
  department: string;
  role: string;
  roleKey: string;
  email: string;
  phone: string;
  employeeId: string;
}

const EMPTY_EDIT_FORM = {
  name: '',
  phone: '',
  email: '',
  employeeId: '',
  designation: '',
  role: ''
};

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

interface RoleOption {
  key: string;
  label: string;
}

const EMPTY_FORM = {
  name: '',
  username: '',
  password: '',
  phone: '',
  email: '',
  employeeId: '',
  designation: '',
  departmentId: '',
  role: '',
  isDepartmentManager: false
};

interface HrEmployeesViewProps {
  // Only an actual HR manager (or admin/superadmin) gets the New Employee
  // form — a plain 'hr'-role employee can still browse the directory below,
  // same split HR Tasks already uses for who may assign vs. just view.
  canCreate: boolean;
  // Who manages a department is decided by admins only; the API refuses it too.
  canSetManager: boolean;
}

export default function HrEmployeesView({ canCreate, canSetManager }: HrEmployeesViewProps) {
  const toast = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = usePersistentFilter('hr.employees.search', '');
  const [deptFilter, setDeptFilter] = usePersistentFilter<string[]>('hr.employees.department', []);
  const [showForm, setShowForm] = useState(false);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const setSuggestedUsername = useCallback((username: string) => setForm((f) => ({ ...f, username })), []);
  useUsernameSuggestion(form.name, form.username, setSuggestedUsername);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState(EMPTY_EDIT_FORM);
  const [saving, setSaving] = useState(false);

  async function load() {
    // HR creates and edits employees here, so the same rule as User
    // Management applies: the cached people lists are stale afterwards.
    invalidatePeopleCaches();
    setLoading(true);
    setLoadFailed(false);
    try {
      const response = await fetch('/api/hr/employees');
      if (!response.ok) throw new Error(String(response.status));
      setEmployees(await response.json());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!canCreate) return;
    // Both are reference lists that only fill the create-employee form's
    // dropdowns, so both are cached. A failure leaves the existing list
    // alone, as the old `if (res.ok)` did.
    Promise.all([
      fetchCached('/api/departments').catch(() => null),
      fetchCached('/api/hr/roles').catch(() => null)
    ]).then(([departments, roles]) => {
      if (departments) setDepartments(departments);
      if (roles) setRoles(roles);
    });
  }, [canCreate]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.username.trim() || !form.password) {
      return toast.error('Name, username, and password are required.');
    }
    if (!form.departmentId) return toast.error('Department is required.');

    setCreating(true);
    try {
      const response = await fetch('/api/hr/employees', {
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
      toast.success('Employee profile created.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this employee.');
    } finally {
      setCreating(false);
    }
  }

  function startEdit(employee: Employee) {
    setEditingId(employee.id);
    setEditForm({
      name: employee.name,
      phone: employee.phone,
      email: employee.email,
      employeeId: employee.employeeId,
      designation: employee.designation,
      role: employee.roleKey
    });
  }

  async function handleEditSave(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    if (!editForm.name.trim()) return toast.error('Name is required.');

    setSaving(true);
    try {
      const response = await fetch(`/api/hr/employees/${editingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setEditingId(null);
      await load();
      toast.success('Employee profile updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this employee.');
    } finally {
      setSaving(false);
    }
  }

  const departmentNames = useMemo(() => [...new Set(employees.map((e) => e.department).filter(Boolean))].sort(), [employees]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter(
      (e) =>
        inSelection(e.department, deptFilter) &&
        (!q || [e.name, e.username, e.department, e.designation, e.role, e.email, e.phone, e.employeeId].some((v) => (v || '').toLowerCase().includes(q)))
    );
  }, [employees, search, deptFilter]);

  const pager = usePagination(filtered, 10);
  const roleCount = useMemo(() => new Set(employees.map((e) => e.role).filter(Boolean)).size, [employees]);
  const missingContact = useMemo(() => employees.filter((e) => !e.email || !e.phone).length, [employees]);

  const columns: TableColumn<Employee>[] = [
    {
      key: 'name',
      header: 'Employee',
      render: (e) => (
        <div className={h.personCell}>
          <span className={h.avatar} aria-hidden="true">{initials(e.name || e.username)}</span>
          <span className={h.personText}>
            <span className={h.personName}>{e.name}</span>
            <span className={h.personSub}>
              @{e.username}
              {e.employeeId ? ` · ${e.employeeId}` : ''}
            </span>
          </span>
        </div>
      )
    },
    {
      key: 'department',
      header: 'Department',
      render: (e) => (
        <div className={h.deptCell}>
          <span className={h.deptName}>{e.department || '—'}</span>
          {e.designation && <span className={h.designation}>{e.designation}</span>}
        </div>
      )
    },
    { key: 'role', header: 'Role', render: (e) => (e.role ? <span className={h.rolePill}>{e.role}</span> : <span className={h.muted}>—</span>) },
    {
      key: 'contact',
      header: 'Contact',
      render: (e) =>
        !e.email && !e.phone ? (
          <span className={h.muted}>No contact details</span>
        ) : (
          <div className={h.contact}>
            {e.email && (
              <a className={h.contactLine} href={`mailto:${e.email}`} onClick={(ev) => ev.stopPropagation()}>
                <Mail aria-hidden="true" />
                <span>{e.email}</span>
              </a>
            )}
            {e.phone && (
              <a className={h.contactLine} href={`tel:${e.phone}`} onClick={(ev) => ev.stopPropagation()}>
                <Phone aria-hidden="true" />
                <span>{e.phone}</span>
              </a>
            )}
          </div>
        )
    },
    // Fixes a mistake after the fact — name typo, wrong phone/email,
    // designation, or job-function role. Department is deliberately not
    // editable here; reassigning someone already in the system stays
    // admin-only (see the PATCH route's own comment).
    ...(canCreate
      ? [
          {
            key: 'actions',
            header: '',
            render: (e: Employee) => (
              <CommonButton variant="ghost" size="sm" leadingIcon={<Pencil />} onClick={() => startEdit(e)}>
                Edit
              </CommonButton>
            )
          } as TableColumn<Employee>
        ]
      : [])
  ];

  if (loading) {
    return (
      <AppShell title="Employees" subtitle="Active employee directory.">
        <SkeletonPage columns={columns.length} rows={8} />
      </AppShell>
    );
  }
  if (loadFailed) {
    return (
      <AppShell title="Employees" subtitle="Active employee directory.">
        <ErrorState message="Could not load employees — check your connection and try again." onRetry={load} />
      </AppShell>
    );
  }

  return (
    <AppShell fillPage title="Employees" subtitle="Active employee directory.">
      <div className={h.statRow}>
        <StatTile value={employees.length} label="Active employees" tone="brand" />
        <StatTile value={departmentNames.length} label="Departments" />
        <StatTile value={roleCount} label="Roles" tone="info" />
        <StatTile value={missingContact} label="Missing email or phone" tone={missingContact ? 'warning' : 'default'} />
      </div>

      <FilterBar>
        <SearchInput placeholder="Search name, username, department, role, contact…" value={search} onChange={(v) => setSearch(v)} />
        {departmentNames.length > 1 && (
          <Dropdown
            multiselect
            value={deptFilter}
            onChange={setDeptFilter}
            options={departmentNames.map((d) => ({ value: d, label: d }))}
            placeholder="All departments"
            label="Department"
          />
        )}
        {canCreate && (
          <>
            <span className={h.toolbarGrow} />
            <CommonButton variant="primary" leadingIcon={<UserPlus />} onClick={() => setShowForm(true)}>
              New Employee
            </CommonButton>
          </>
        )}
      </FilterBar>

      <Table
        columns={columns}
        rows={pager.rows}
        rowKey={(e) => e.id}
        empty={
          <EmptyState
            icon={Users}
            title={employees.length === 0 ? 'No employees yet' : 'No employees match'}
            message={employees.length === 0 ? 'Active employees will appear here.' : 'Try a different search or department.'}
          />
        }
      />
      <TablePager {...pager.props} noun="employees" />

      {showForm && (
        <Modal
          title="New Employee"
          ariaLabel="Create employee profile"
          size="wide"
          onClose={() => setShowForm(false)}
          dismissible={!creating}
          footer={
            <>
              <ToolbarButton onClick={() => setShowForm(false)} disabled={creating}>Cancel</ToolbarButton>
              <SubmitButton form="hr-employee-create" disabled={creating}>{creating ? 'Creating…' : 'Create Employee'}</SubmitButton>
            </>
          }
        >
          <form id="hr-employee-create" onSubmit={handleCreate}>
            <div className={h.formSection}>Login</div>
            <FieldRow>
              <Field label="Full Name">
                <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
              </Field>
              <Field label="Username">
                <Input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} required />
              </Field>
              <Field label="Temporary Password">
                <Input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required minLength={6} />
              </Field>
            </FieldRow>
            <div className={h.formGap} />
            <div className={h.formSection}>Position</div>
            <FieldRow>
              <Field label="Department">
                <Select value={form.departmentId} onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value }))} required>
                  <option value="">Select department</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Role">
                <Select value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
                  <option value="">Employee (default)</option>
                  {roles.map((r) => (
                    <option key={r.key} value={r.key}>{r.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Designation">
                <Input value={form.designation} onChange={(e) => setForm((f) => ({ ...f, designation: e.target.value }))} />
              </Field>
            </FieldRow>
            {canSetManager && <Field>
              <label className={h.checkLabel}>
                <input
                  type="checkbox"
                  checked={form.isDepartmentManager}
                  onChange={(e) => setForm((f) => ({ ...f, isDepartmentManager: e.target.checked }))}
                />
                Make this person a manager of the selected department
              </label>
            </Field>}
            <div className={h.formGap} />
            <div className={h.formSection}>Contact</div>
            <FieldRow>
              <Field label="Phone">
                <Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </Field>
              <Field label="Email">
                <Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
              </Field>
              <Field label="Employee ID">
                <Input value={form.employeeId} onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))} />
              </Field>
            </FieldRow>
          </form>
        </Modal>
      )}

      {editingId && (
        <Modal
          title="Edit Employee"
          ariaLabel="Edit employee profile"
          onClose={() => setEditingId(null)}
          dismissible={!saving}
          footer={
            <>
              <ToolbarButton onClick={() => setEditingId(null)} disabled={saving}>Cancel</ToolbarButton>
              <SubmitButton form="hr-employee-edit" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</SubmitButton>
            </>
          }
        >
          <form id="hr-employee-edit" onSubmit={handleEditSave}>
            <FieldRow>
              <Field label="Full Name">
                <Input value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} required />
              </Field>
              <Field label="Designation">
                <Input value={editForm.designation} onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))} />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Role">
                <Select value={editForm.role} onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value }))}>
                  <option value="">Employee (default)</option>
                  {roles.map((r) => (
                    <option key={r.key} value={r.key}>{r.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Employee ID">
                <Input value={editForm.employeeId} onChange={(e) => setEditForm((f) => ({ ...f, employeeId: e.target.value }))} />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Phone">
                <Input value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} />
              </Field>
              <Field label="Email">
                <Input type="email" value={editForm.email} onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} />
              </Field>
            </FieldRow>
            {/* Department isn't here on purpose — reassigning an existing
                employee to a different department stays admin-only. */}
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
