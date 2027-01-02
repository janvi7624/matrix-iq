'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ModuleConfigRecord, ModulePermissionAction, RolePermissions, RoleRecord } from '@/lib/types';
import AppShell from '@/components/AppShell';
import historyStyles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import { useShellData } from '@/lib/shellDataStore';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { usePrompt } from '@/components/ui/PromptDialog';
import { Plus, ShieldCheck, Pencil, Copy, Power, Trash2 } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import CommonChip from '@/components/ui/CommonChip';
import { SkeletonTable } from '@/components/ui/Skeleton';
import pageStyles from './rolesPage.module.css';
import RowActions from '@/components/ui/RowActions';
import Modal from '@/components/ui/Modal';

const PERMISSION_ACTIONS: { key: ModulePermissionAction; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'export', label: 'Export' },
  { key: 'print', label: 'Print' },
  { key: 'approve', label: 'Approve' },
  { key: 'reject', label: 'Reject' },
  { key: 'assign', label: 'Assign' },
  // The 10th and last ModulePermissionAction (lib/types.ts). It was the only
  // one this matrix never rendered, which made the screen lie by omission:
  // 'manage' is what grants quotation pricing (canEditQuotationPricing) and
  // the TMS tab-access bits, so a role could hold a permission with no column
  // to show it and no way to clear it. Worse, "Select entire row" and
  // "Clear All Permissions" rebuild a module's set from THIS list alone, so
  // they silently deleted any 'manage' bit they met.
  { key: 'manage', label: 'Manage' }
];

const GLOBAL_CAPABILITIES: { key: keyof Pick<RolePermissions, 'manageSettings' | 'manageUsers' | 'manageRoles' | 'manageDepartments' | 'viewAllDepartments'>; label: string; hint?: string }[] = [
  { key: 'manageUsers', label: 'Manage Users' },
  { key: 'manageRoles', label: 'Manage Roles' },
  { key: 'manageDepartments', label: 'Manage Departments' },
  { key: 'manageSettings', label: 'Manage Settings' },
  { key: 'viewAllDepartments', label: 'View All Departments’ Data', hint: 'Sees every department’s Projects, Quotations, Site Visits, Leads, Delivery Challans, and Marketing Requests — not just their own department’s. Off by default for Manager; on for Admin/Super Admin.' }
];

function blankPermissions(): RolePermissions {
  return { modules: {}, manageSettings: false, manageUsers: false, manageRoles: false, manageDepartments: false, viewAllDepartments: false };
}

export default function RoleManagementPage() {
  // Managers may look; the server refuses their changes.
  const viewerRole = useShellData().sidebar?.viewer?.role;
  const canEdit = viewerRole === 'admin' || viewerRole === 'superadmin';
  const toast = useToast();
  const confirm = useConfirm();
  const promptText = usePrompt();
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [modules, setModules] = useState<ModuleConfigRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivileged, setIsPrivileged] = useState(false);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  const [editing, setEditing] = useState<RoleRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [editState, setEditState] = useState<{ label: string; description: string } | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  async function load() {
    setStatus('Loading...');
    try {
      const [rolesRes, modulesRes] = await Promise.all([fetch('/api/admin/roles'), fetch('/api/admin/modules')]);
      if (!rolesRes.ok) throw new Error(String(rolesRes.status));
      const rolesData: RoleRecord[] = await rolesRes.json();
      const modulesData: ModuleConfigRecord[] = modulesRes.ok ? await modulesRes.json() : [];
      setRoles(rolesData);
      setModules(modulesData);
      setStatus(`${rolesData.length} role${rolesData.length === 1 ? '' : 's'}.`);
    } catch {
      setStatus('Could not load roles. Refresh to try again.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  const selectedRole = useMemo(() => roles.find((r) => r.id === selectedId) || null, [roles, selectedId]);

  const modulesBySection = useMemo(() => {
    const groups = new Map<string, ModuleConfigRecord[]>();
    modules.forEach((m) => {
      const list = groups.get(m.section) || [];
      list.push(m);
      groups.set(m.section, list);
    });
    for (const list of groups.values()) list.sort((a, b) => a.order - b.order);
    return groups;
  }, [modules]);

  const [showAdd, setShowAdd] = useState(false);
  function closeAdd() {
    setShowAdd(false);
    setCreateError('');
    setLabel('');
    setDescription('');
    setIsPrivileged(false);
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const response = await fetch('/api/admin/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label.trim(), description: description.trim(), isPrivileged, permissions: blankPermissions() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setCreateError(body?.error || 'Could not create role.');
        return;
      }
      setLabel('');
      setDescription('');
      setIsPrivileged(false);
      setShowAdd(false);
      await load();
    } catch {
      setCreateError('Could not reach the server.');
    } finally {
      setCreating(false);
    }
  }

  async function patch(id: string, body: Record<string, unknown>): Promise<boolean> {
    const response = await fetch(`/api/admin/roles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      toast.error(errBody?.error || 'Could not save changes.');
      return false;
    }
    await load();
    return true;
  }

  function startEdit(r: RoleRecord) {
    setEditing(r);
    setEditState({ label: r.label, description: r.description });
  }

  function closeEdit() {
    setEditing(null);
    setEditState(null);
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing || !editState) return;
    setSaving(true);
    try {
      const ok = await patch(editing.id, { label: editState.label.trim(), description: editState.description.trim() });
      if (ok) {
        closeEdit();
        toast.success('Role saved.');
      }
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  }

  async function togglePrivileged(r: RoleRecord) {
    await patch(r.id, { isPrivileged: !r.isPrivileged });
  }

  async function toggleStatus(r: RoleRecord) {
    await patch(r.id, { status: r.status === 'active' ? 'inactive' : 'active' });
  }

  async function handleClone(r: RoleRecord) {
    const newLabel = await promptText({ title: `New role name (cloned from "${r.label}"):`, defaultValue: `${r.label} (Copy)` });
    if (!newLabel) return;
    const response = await fetch(`/api/admin/roles/${r.id}/clone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: newLabel.trim() })
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error || 'Could not clone role.');
      return;
    }
    await load();
  }

  async function handleDelete(r: RoleRecord) {
    const ok = await confirm({ message: `Delete role "${r.label}"? This cannot be undone.`, danger: true });
    if (!ok) return;
    const response = await fetch(`/api/admin/roles/${r.id}`, { method: 'DELETE' });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error || 'Could not delete role.');
      return;
    }
    if (selectedId === r.id) setSelectedId(null);
    await load();
  }

  async function toggleGlobalCapability(r: RoleRecord, capability: (typeof GLOBAL_CAPABILITIES)[number]['key']) {
    const permissions: RolePermissions = { ...r.permissions, [capability]: !r.permissions[capability] };
    await patch(r.id, { permissions });
  }

  async function toggleModuleAction(r: RoleRecord, moduleKey: string, action: ModulePermissionAction) {
    const currentSet = r.permissions.modules[moduleKey] || {};
    const nextValue = !currentSet[action];
    const permissions: RolePermissions = {
      ...r.permissions,
      modules: { ...r.permissions.modules, [moduleKey]: { ...currentSet, [action]: nextValue } }
    };
    await patch(r.id, { permissions });
  }

  // "Select Entire Row" — every action for one module, in a single save.
  async function toggleModuleRow(r: RoleRecord, moduleKey: string) {
    const currentSet = r.permissions.modules[moduleKey] || {};
    const allOn = PERMISSION_ACTIONS.every((a) => currentSet[a.key]);
    const nextSet: RolePermissions['modules'][string] = {};
    PERMISSION_ACTIONS.forEach((a) => { nextSet[a.key] = !allOn; });
    const permissions: RolePermissions = { ...r.permissions, modules: { ...r.permissions.modules, [moduleKey]: nextSet } };
    await patch(r.id, { permissions });
  }

  // "Select Entire Column" — one action across every module in a section, in a single save.
  async function toggleActionColumn(r: RoleRecord, sectionModules: ModuleConfigRecord[], action: ModulePermissionAction) {
    const allOn = sectionModules.every((m) => !!(r.permissions.modules[m.key] || {})[action]);
    const modules = { ...r.permissions.modules };
    sectionModules.forEach((m) => {
      modules[m.key] = { ...(modules[m.key] || {}), [action]: !allOn };
    });
    await patch(r.id, { permissions: { ...r.permissions, modules } });
  }

  async function setAllPermissions(r: RoleRecord, value: boolean) {
    const modulesMap: RolePermissions['modules'] = {};
    modules.forEach((m) => {
      const set: RolePermissions['modules'][string] = {};
      PERMISSION_ACTIONS.forEach((a) => { set[a.key] = value; });
      modulesMap[m.key] = set;
    });
    await patch(r.id, { permissions: { modules: modulesMap, manageSettings: value, manageUsers: value, manageRoles: value, manageDepartments: value } });
  }

  function toggleGroup(section: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
  }

  return (
    <AppShell fillPage={!selectedRole} title="Role Management" subtitle="Administration › create roles and configure what each one can see and do — no code required.">
        <div className={pageStyles.topBar}>
          <h2 className={`${calcStyles.h2} ${calcStyles.h2Flush}`}>Roles</h2>
          {canEdit && <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setShowAdd(true)}>Add role</CommonButton>}
        </div>

        {showAdd && (
          <Modal
            title="Add role"
            ariaLabel="Add a role"
            onClose={closeAdd}
            dismissible={!creating}
            footer={
              <>
                <CommonButton variant="secondary" onClick={closeAdd} disabled={creating}>Cancel</CommonButton>
                <CommonButton type="submit" form="add-role-form" variant="primary" leadingIcon={creating ? undefined : <Plus />} disabled={creating}>{creating ? 'Adding...' : 'Add role'}</CommonButton>
              </>
            }
          >
            <form id="add-role-form" className={pageStyles.modalForm} onSubmit={handleCreate}>
              {createError && <div className={historyStyles.loginError}>{createError}</div>}
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="roleLabel">Role name</label>
                <input id="roleLabel" className={calcStyles.formControl} type="text" value={label} onChange={(e) => setLabel(e.target.value)} required autoFocus />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="roleDesc">Description (optional)</label>
                <input id="roleDesc" className={calcStyles.formControl} type="text" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
              <label className={pageStyles.privilegedCheckboxLabel}>
                <input type="checkbox" checked={isPrivileged} onChange={(e) => setIsPrivileged(e.target.checked)} />
                Privileged (reaches the Administration area and sees org-wide records, not just their own)
              </label>
            </form>
          </Modal>
        )}

        {editing && editState && (
          <Modal
            title="Edit role"
            ariaLabel={`Edit role ${editing.label}`}
            onClose={closeEdit}
            dismissible={!saving}
            footer={
              <>
                <CommonButton variant="secondary" onClick={closeEdit} disabled={saving}>Cancel</CommonButton>
                <CommonButton type="submit" form="edit-role-form" variant="primary" loading={saving} loadingLabel="Saving...">Save changes</CommonButton>
              </>
            }
          >
            <form id="edit-role-form" className={pageStyles.modalForm} onSubmit={saveEdit}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="editRoleLabel">Role name</label>
                <input id="editRoleLabel" className={calcStyles.formControl} value={editState.label} onChange={(e) => setEditState({ ...editState, label: e.target.value })} required />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="editRoleDesc">Description (optional)</label>
                <input id="editRoleDesc" className={calcStyles.formControl} value={editState.description} onChange={(e) => setEditState({ ...editState, description: e.target.value })} />
              </div>
            </form>
          </Modal>
        )}

        {roles.length === 0 && status === 'Loading...' ? (
          <SkeletonTable columns={5} rows={6} />
        ) : (
        <>
        <div className={historyStyles.status}>{status === 'Loading...' ? '' : status}</div>
        <div className={historyStyles.tableWrap}>
          <table className={historyStyles.table}>
            <thead>
              <tr>
                <th>Role</th>
                <th>Description</th>
                <th>Privileged</th>
                <th>Status</th>
                <th className={historyStyles.colActionsSticky}></th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => {
                return (
                  <tr key={r.id} className={selectedId === r.id ? pageStyles.selectedRowHighlight : undefined}>
                    <td>
                      {r.label}
                      {r.isSystem && <span className={`${historyStyles.rolePill} ${historyStyles.rolePillBackoffice} ${pageStyles.ml6}`}>Built-in</span>}
                    </td>
                    <td>{r.description || '-'}</td>
                    <td>
                      <input type="checkbox" checked={r.isPrivileged} disabled={!canEdit} aria-label={`${r.label} is privileged`} onChange={() => togglePrivileged(r)} />
                    </td>
                    <td>
                      <span className={`${historyStyles.statusPill} ${r.status === 'active' ? historyStyles.statusPillActive : historyStyles.statusPillInactive}`}>
                        {r.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className={historyStyles.colActionsSticky}>
                      <RowActions
                        label={`Actions for role ${r.label}`}
                        actions={[
                          {
                            key: 'permissions',
                            label: selectedId === r.id ? 'Hide permissions' : canEdit ? 'Configure permissions' : 'View permissions',
                            icon: <ShieldCheck />,
                            onClick: () => setSelectedId(r.id === selectedId ? null : r.id)
                          },
                          { key: 'edit', label: 'Edit', icon: <Pencil />, hidden: !canEdit, onClick: () => startEdit(r) },
                          { key: 'clone', label: 'Clone', icon: <Copy />, hidden: !canEdit, onClick: () => handleClone(r) },
                          { key: 'status', label: r.status === 'active' ? 'Deactivate' : 'Activate', icon: <Power />, hidden: !canEdit, onClick: () => toggleStatus(r) },
                          { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, hidden: !canEdit || r.isSystem, onClick: () => handleDelete(r) }
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
        )}

        {selectedRole && (
          <div className={pageStyles.mt24}>
            <h2 className={calcStyles.h2}>Permissions for &ldquo;{selectedRole.label}&rdquo;</h2>
            <div className={`${historyStyles.status} ${calcStyles.mb12}`}>
              {canEdit ? 'Changes save immediately.' : 'Only an Admin or Super Admin can change these.'} Actions left unchecked here fall back to the role&apos;s Privileged flag above for modules that don&apos;t have an explicit permission set yet.
            </div>

            <div className={historyStyles.permToolbar}>
              <CommonButton variant="secondary" size="md" onClick={() => setCollapsedGroups(new Set())}>Expand All</CommonButton>
              <CommonButton variant="secondary" size="md" onClick={() => setCollapsedGroups(new Set(modulesBySection.keys()))}>Collapse All</CommonButton>
              {canEdit && (
                <>
                  <span className={pageStyles.toolbarDivider} />
                  <CommonButton variant="secondary" size="md" onClick={() => setAllPermissions(selectedRole, true)}>Select All Permissions</CommonButton>
                  <CommonButton variant="secondary" size="md" onClick={() => setAllPermissions(selectedRole, false)}>Clear All Permissions</CommonButton>
                </>
              )}
            </div>

            <div className={`${calcStyles.sectionPanel} ${pageStyles.globalCapsPanel}`}>
              <div className={`${historyStyles.navGroupLabel} ${calcStyles.h2Flush}`}>Global capabilities</div>
              <div className={pageStyles.capsWrap}>
                {GLOBAL_CAPABILITIES.map((cap) => (
                  <CommonChip
                    key={cap.key}
                    title={cap.hint}
                    selected={!!selectedRole.permissions[cap.key]}
                    disabled={!canEdit}
                    onClick={() => toggleGlobalCapability(selectedRole, cap.key)}
                  >
                    {cap.label}
                  </CommonChip>
                ))}
              </div>
            </div>

            {[...modulesBySection.entries()].map(([section, list]) => {
              const collapsed = collapsedGroups.has(section);
              return (
                <div key={section} className={historyStyles.permGroup}>
                  <button type="button" className={historyStyles.permGroupHeader} onClick={() => toggleGroup(section)}>
                    <span className={`${historyStyles.permGroupChevron} ${!collapsed ? historyStyles.permGroupChevronOpen : ''}`}>▶</span>
                    {section}
                    <span className={historyStyles.permGroupCount}>{list.length} module{list.length === 1 ? '' : 's'}</span>
                  </button>
                  {!collapsed && (
                    <div className={`${historyStyles.permTableScroll} ${pageStyles.permScroll}`}>
                      <table className={historyStyles.permTable}>
                        <thead>
                          <tr>
                            <th>Module</th>
                            {PERMISSION_ACTIONS.map((a) => (
                              <th key={a.key}>
                                <button
                                  type="button"
                                  className={historyStyles.permColumnHeaderBtn}
                                  title={`Toggle "${a.label}" for every module in ${section}`}
                                  disabled={!canEdit}
                                  onClick={() => toggleActionColumn(selectedRole, list, a.key)}
                                >
                                  <input type="checkbox" readOnly checked={list.every((m) => !!(selectedRole.permissions.modules[m.key] || {})[a.key])} />
                                  {a.label}
                                </button>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {list.map((m) => {
                            const set = selectedRole.permissions.modules[m.key] || {};
                            const allOn = PERMISSION_ACTIONS.every((a) => set[a.key]);
                            return (
                              <tr key={m.key}>
                                <td className={historyStyles.permModuleCell}>
                                  <label className={historyStyles.permRowSelectLabel} title="Select entire row">
                                    <input type="checkbox" checked={allOn} disabled={!canEdit} onChange={() => toggleModuleRow(selectedRole, m.key)} />
                                    {m.label}
                                  </label>
                                </td>
                                {PERMISSION_ACTIONS.map((a) => (
                                  <td key={a.key}>
                                    <label className={historyStyles.permCheckboxLabel}>
                                      <input type="checkbox" checked={!!set[a.key]} disabled={!canEdit} onChange={() => toggleModuleAction(selectedRole, m.key, a.key)} />
                                    </label>
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
    </AppShell>
  );
}
