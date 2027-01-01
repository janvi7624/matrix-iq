'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { DepartmentRecord } from '@/lib/types';
import { ArrowDown, ArrowUp, LayoutGrid, Plus, Pencil, Power, Trash2 } from 'lucide-react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import historyStyles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import { useShellData } from '@/lib/shellDataStore';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import pageStyles from './departmentsPage.module.css';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { fetchCached, invalidatePeopleCaches } from '@/lib/fetchCached';
import RowActions from '@/components/ui/RowActions';
import PersonPicker from '@/components/ui/PersonPicker';
import SearchInput from '@/components/ui/SearchInput';
import Modal from '@/components/ui/Modal';
import { usePersistentFilter } from '@/lib/persistentFilter';
import DepartmentFeaturesDialog from '@/components/DepartmentFeaturesDialog';
import DepartmentSuggestions from '@/components/DepartmentSuggestions';

export default function DepartmentMasterPage() {
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [q, setQ] = usePersistentFilter('admin.departments.search', '');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DepartmentRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [editState, setEditState] = useState<{ name: string; description: string; managerIds: string[] } | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [users, setUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [featuresFor, setFeaturesFor] = useState<DepartmentRecord | null>(null);
  // Names, status and managers decide who has HR, Accounts and Administration
  // rights. The server refuses them for everyone else (lib/departmentRules.ts).
  const viewerRole = useShellData().sidebar?.viewer?.role;
  const isAdmin = viewerRole === 'admin' || viewerRole === 'superadmin';
  const toast = useToast();
  const confirm = useConfirm();

  // First load only: a reload after an edit keeps the current rows on screen.
  const firstLoad = status === 'Loading...' && departments.length === 0;

  async function load() {
    // Same reasoning as User Management: every write here reloads the list,
    // and a renamed department or a changed manager has to reach the cached
    // /api/departments and /api/departments/managers other screens hold.
    invalidatePeopleCaches();
    setStatus('Loading...');
    try {
      const response = await fetch('/api/admin/departments');
      if (!response.ok) throw new Error(String(response.status));
      const data: DepartmentRecord[] = await response.json();
      setDepartments(data);
      setStatus(`${data.length} department${data.length === 1 ? '' : 's'}.`);
    } catch {
      setStatus('Could not load departments. Refresh to try again.');
    }
  }

  useEffect(() => {
    load();
    fetchCached('/api/users/lite')
      .then(setUsers)
      .catch(() => setUsers([]));
  }, []);

  const visible = useMemo(() => {
    if (!q.trim()) return departments;
    const needle = q.trim().toLowerCase();
    return departments.filter((d) => d.name.toLowerCase().includes(needle) || d.description.toLowerCase().includes(needle));
  }, [departments, q]);

  const [showAdd, setShowAdd] = useState(false);
  function closeAdd() {
    setShowAdd(false);
    setCreateError('');
    setName('');
    setDescription('');
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const response = await fetch('/api/admin/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setCreateError(body?.error || 'Could not add department.');
        return;
      }
      setName('');
      setDescription('');
      setShowAdd(false);
      await load();
    } catch {
      setCreateError('Could not reach the server.');
    } finally {
      setCreating(false);
    }
  }

  async function patch(id: string, body: Record<string, unknown>): Promise<boolean> {
    setRowError((prev) => ({ ...prev, [id]: '' }));
    const response = await fetch(`/api/admin/departments/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      setRowError((prev) => ({ ...prev, [id]: errBody?.error || 'Could not save changes.' }));
      return false;
    }
    await load();
    return true;
  }

  function startEdit(d: DepartmentRecord) {
    setRowError((prev) => ({ ...prev, [d.id]: '' }));
    setEditing(d);
    setEditState({ name: d.name, description: d.description, managerIds: d.managerIds });
  }

  function closeEdit() {
    if (editing) setRowError((prev) => ({ ...prev, [editing.id]: '' }));
    setEditing(null);
    setEditState(null);
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing || !editState) return;
    setSaving(true);
    try {
      const ok = await patch(editing.id, { description: editState.description.trim(), ...(isAdmin && { name: editState.name.trim(), managerIds: editState.managerIds }) });
      if (ok) {
        closeEdit();
        toast.success('Department saved.');
      }
    } catch {
      setRowError((prev) => ({ ...prev, [editing.id]: 'Could not reach the server.' }));
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(d: DepartmentRecord) {
    const next = d.status === 'active' ? 'inactive' : 'active';
    await patch(d.id, { status: next });
  }

  async function move(id: string, direction: -1 | 1) {
    const list = [...departments].sort((a, b) => a.order - b.order);
    const index = list.findIndex((d) => d.id === id);
    const swapWith = index + direction;
    if (index === -1 || swapWith < 0 || swapWith >= list.length) return;
    [list[index], list[swapWith]] = [list[swapWith], list[index]];
    const response = await fetch('/api/admin/departments/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedIds: list.map((d) => d.id) })
    });
    if (!response.ok) {
      toast.error('Could not reorder.');
      return;
    }
    await load();
  }

  async function handleDelete(d: DepartmentRecord) {
    if (!(await confirm({ message: `Delete department "${d.name}"? This cannot be undone.`, danger: true }))) return;
    const response = await fetch(`/api/admin/departments/${d.id}`, { method: 'DELETE' });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error || 'Could not delete department.');
      return;
    }
    await load();
  }

  return (
    <AppShell fillPage title="Department Master" subtitle="Administration › departments, their managers, and which features their employees can see.">
        <div className={pageStyles.topBar}>
          <h2 className={`${calcStyles.h2} ${calcStyles.h2Flush}`}>Departments</h2>
          <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setShowAdd(true)}>Add department</CommonButton>
        </div>

        {/* Only after the list has loaded, keyed on the department set so it refreshes after any add/remove. The server still enforces who may delete. */}
        {!firstLoad && <DepartmentSuggestions refreshKey={departments.map((d) => d.id).sort().join(',')} onChanged={load} canDelete />}

        {showAdd && (
          <Modal
            title="Add department"
            ariaLabel="Add a department"
            onClose={closeAdd}
            dismissible={!creating}
            footer={
              <>
                <CommonButton variant="secondary" onClick={closeAdd} disabled={creating}>Cancel</CommonButton>
                <CommonButton type="submit" form="add-dept-form" variant="primary" leadingIcon={<Plus />} loading={creating} loadingLabel="Adding...">Add department</CommonButton>
              </>
            }
          >
            <form id="add-dept-form" className={pageStyles.modalForm} onSubmit={handleCreate}>
              {createError && <div className={historyStyles.loginError}>{createError}</div>}
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="deptName">Department name</label>
                <input id="deptName" className={calcStyles.formControl} type="text" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="deptDesc">Description (optional)</label>
                <input id="deptDesc" className={calcStyles.formControl} type="text" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
            </form>
          </Modal>
        )}

        {editing && editState && (
          <Modal
            title={isAdmin ? 'Edit department' : `Edit ${editing.name}`}
            ariaLabel={`Edit ${editing.name}`}
            size="wide"
            onClose={closeEdit}
            dismissible={!saving}
            footer={
              <>
                <CommonButton variant="secondary" onClick={closeEdit} disabled={saving}>Cancel</CommonButton>
                <CommonButton type="submit" form="edit-dept-form" variant="primary" loading={saving} loadingLabel="Saving...">Save changes</CommonButton>
              </>
            }
          >
            <form id="edit-dept-form" className={pageStyles.modalForm} onSubmit={saveEdit}>
              {rowError[editing.id] && <div className={historyStyles.loginError} role="alert">{rowError[editing.id]}</div>}
              {isAdmin && (
                <div className={calcStyles.field}>
                  <label className={calcStyles.label} htmlFor="editDeptName">Department name</label>
                  <input id="editDeptName" className={calcStyles.formControl} value={editState.name} onChange={(e) => setEditState({ ...editState, name: e.target.value })} required />
                </div>
              )}
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="editDeptDesc">Description (optional)</label>
                <input id="editDeptDesc" className={calcStyles.formControl} value={editState.description} onChange={(e) => setEditState({ ...editState, description: e.target.value })} />
              </div>
              {/* Enter in the people search must not submit the form. */}
              <div className={calcStyles.field} onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault(); }}>
                <span className={calcStyles.label}>Managers</span>
                {isAdmin ? (
                  <PersonPicker
                    multiple
                    options={users.map((u) => ({ ...u, department: '', role: '' }))}
                    selectedIds={editState.managerIds}
                    onChange={(managerIds) => setEditState((prev) => prev && { ...prev, managerIds })}
                    placeholder="Search people…"
                    emptyMessage="No users available."
                  />
                ) : (
                  <span>{editing.managerNames.join(', ') || <span className={pageStyles.mutedNote55}>No manager set</span>}</span>
                )}
              </div>
            </form>
          </Modal>
        )}

        {featuresFor && <DepartmentFeaturesDialog departmentId={featuresFor.id} departmentName={featuresFor.name} onClose={() => setFeaturesFor(null)} />}

        <div className={historyStyles.toolbar}>
          <SearchInput placeholder="Search departments..." value={q} onChange={(v) => setQ(v)} />
        </div>
        {!firstLoad && <div className={historyStyles.status}>{status}</div>}
        {firstLoad ? (
          <SkeletonTable columns={6} rows={6} />
        ) : (
        <div className={historyStyles.tableWrap}>
          <table className={historyStyles.table}>
            <thead>
              <tr>
                <th>Order</th>
                <th>Name</th>
                <th>Description</th>
                <th>Manager</th>
                <th>Status</th>
                <th className={historyStyles.colActionsSticky}></th>
              </tr>
            </thead>
            <tbody>
              {[...visible].sort((a, b) => a.order - b.order).map((d, i, arr) => {
                return (
                  <tr key={d.id}>
                    <td>
                      <div className={pageStyles.reorderRow}>
                        <CommonButton variant="outlined" size="sm" iconOnly leadingIcon={<ArrowUp />} aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => move(d.id, -1)} />
                        <CommonButton variant="outlined" size="sm" iconOnly leadingIcon={<ArrowDown />} aria-label="Move down" title="Move down" disabled={i === arr.length - 1} onClick={() => move(d.id, 1)} />
                      </div>
                    </td>
                    <td>{d.name}</td>
                    <td>{d.description || '-'}</td>
                    <td>{d.managerNames.length ? d.managerNames.join(', ') : <span className={pageStyles.mutedNote55}>No manager set</span>}</td>
                    <td>
                      <span className={`${historyStyles.statusPill} ${d.status === 'active' ? historyStyles.statusPillActive : historyStyles.statusPillInactive}`}>
                        {d.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className={historyStyles.colActionsSticky}>
                      <RowActions
                        label={`Actions for ${d.name}`}
                        actions={[
                          { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => startEdit(d) },
                          { key: 'features', label: 'Features', icon: <LayoutGrid />, onClick: () => setFeaturesFor(d) },
                          { key: 'status', label: d.status === 'active' ? 'Deactivate' : 'Activate', icon: <Power />, hidden: !isAdmin, onClick: () => toggleStatus(d) },
                          { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(d) }
                        ]}
                      />
                      {editing?.id !== d.id && rowError[d.id] && <div className={historyStyles.loginError}>{rowError[d.id]}</div>}
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 && (
                <tr><td colSpan={6} className={historyStyles.empty}>No departments match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        )}
    </AppShell>
  );
}
