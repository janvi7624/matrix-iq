'use client';

import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { PartnerRecord, PartnerStatus } from '@/lib/types';
import { PROJECT_DEPARTMENTS, PROJECT_DEPARTMENT_LABEL } from '@/lib/projectDepartmentOptions';
import { PARTNER_ROLE_KEYS, PARTNER_ROLE_LABEL } from '@/lib/partnerRoles';
import { PARTNER_DOCUMENT_KINDS } from '@/lib/partnerOnboarding';
import PartnerApprovalPanel, { ApprovalInfo } from './PartnerApprovalPanel';
import StateCitySelect from './ui/StateCitySelect';
import { Plus, UserX, UserCheck, KeyRound, Pencil } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import { SkeletonDetail } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import pageStyles from './partnerDetail.module.css';
import { fetchCached } from '@/lib/fetchCached';
import { usePersistentFilter } from '@/lib/persistentFilter';
import RowActions from './ui/RowActions';
import Select from './ui/Select';
import Modal from './ui/Modal';
import SegmentedToggle from './ui/SegmentedToggle';
import pd from './partnerDetailView.module.css';

export interface PartnerDocumentRow {
  kind: (typeof PARTNER_DOCUMENT_KINDS)[number];
  files: { name: string; path: string }[];
  status: 'pending' | 'approved' | 'rejected';
  submitted_at: string;
  reviewed_by_name: string;
  review_remarks: string;
}

interface PartnerUser {
  id: string;
  username: string;
  name: string;
  email: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  lastLoginAt: string;
}

const STATUS_LABEL: Record<PartnerStatus, string> = {
  pending: 'Pending setup',
  active: 'Active',
  suspended: 'Suspended',
  inactive: 'Inactive'
};

// Mirrors ALLOWED_STATUS_TRANSITIONS in lib/partnerStore.ts. The server is
// the authority — an illegal transition is refused there with a 409 — this
// only decides which buttons are worth offering.
const NEXT_STATUSES: Record<PartnerStatus, PartnerStatus[]> = {
  pending: ['inactive'],
  active: ['suspended', 'inactive'],
  suspended: ['active', 'inactive'],
  inactive: ['active']
};

// The one partner detail screen, rendered by BOTH /partners/[id] (the
// Partner module, for the salesperson whose partner this is) and
// /admin/partners/[id] (the org-wide administrative view). One component, so
// the two audiences cannot drift into different behaviour — and the APIs it
// calls do their own per-viewer authorization, so sharing it grants nothing.
export default function PartnerDetailView({ id }: { id: string }) {
  // The two routes this view renders under lead back to their own list —
  // /admin/partners is org-wide and 403s for a non-privileged creator/RM.
  const allPartnersHref = usePathname()?.startsWith('/admin') ? '/admin/partners' : '/partners';
  const [partner, setPartner] = useState<PartnerRecord | null>(null);
  const [users, setUsers] = useState<PartnerUser[]>([]);
  const [staff, setStaff] = useState<{ id: string; username: string; name: string }[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState<Partial<PartnerRecord>>({});
  const [showUserForm, setShowUserForm] = useState(false);
  const [tab, setTab] = usePersistentFilter<'details' | 'approval' | 'logins'>('partners.detail.tab', 'details');
  const [userForm, setUserForm] = useState({ username: '', name: '', email: '', phone: '', role: 'partner-admin' });
  const [issuing, setIssuing] = useState(false);
  // Surfaced once, never stored — see the credentialBox comment in the CSS.
  const [credential, setCredential] = useState<{ username: string; password: string } | null>(null);
  const [documents, setDocuments] = useState<PartnerDocumentRow[]>([]);
  const [approval, setApproval] = useState<ApprovalInfo | null>(null);
  // False for a Sales/Accounts/Admin approver who is not this partner's
  // creator/RM — they review and decide, but don't edit the account.
  const [canManageRecord, setCanManageRecord] = useState(true);
  const [deciding, setDeciding] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/admin/partners/${id}`);
      if (!response.ok) {
        setStatus(response.status === 404 ? 'Partner not found.' : 'Could not load this partner.');
        return;
      }
      const data: { partner: PartnerRecord; users: PartnerUser[] } = await response.json();
      setPartner(data.partner);
      setUsers(data.users);
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, [id]);

  const loadDocuments = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/partners/${id}/documents`);
      if (!res.ok) return;
      const body = await res.json();
      setDocuments(body.documents || []);
      setApproval(body.approval || null);
      setCanManageRecord(body.canManage !== false);
    } catch {
      // The rest of the page stays usable without this panel.
    }
  }, [id]);

  // Approve or reject one onboarding document. A rejection carries a reason —
  // it is the only thing that tells the partner what to change, and the API
  // refuses a rejection without one.
  // Supply a document ourselves, rather than waiting for the partner to
  // upload it. Two steps: store the file, then record it against the
  // document — the same shape the partner's own upload uses.
  async function uploadForPartner(kind: string, files: FileList | null) {
    if (!files?.length) return;
    setUploading(kind);
    setError('');
    try {
      const fd = new FormData();
      fd.append('folder', 'partner-documents');
      for (let i = 0; i < files.length; i++) fd.append('files', files[i]);
      const stored = await fetch('/api/uploads', { method: 'POST', body: fd });
      const storedBody = await stored.json().catch(() => null);
      if (!stored.ok) { setError(storedBody?.error || 'Upload failed.'); return; }

      const paths: string[] = storedBody?.urls || [];
      const res = await fetch(`/api/admin/partners/${id}/documents`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, files: paths.map((path, i) => ({ path, name: files[i]?.name || 'document' })) })
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error || 'Could not record that document.'); return; }
      await Promise.all([loadDocuments(), load()]);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setUploading(null);
    }
  }

  // The current step's approver approves or sends the set back. A rejection
  // carries a reason and names the documents to replace — the API refuses a
  // rejection without a reason.
  async function decide(decision: 'approved' | 'rejected', remarks: string, rejectKinds: string[]): Promise<boolean> {
    if (!approval || !approval.stage || approval.stage === 'approved') return false;
    setDeciding(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/partners/${id}/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: approval.stage, decision, remarks, rejectKinds })
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error || 'Could not record that decision.');
        return false;
      }
      // Reload the partner too: the final approval stamps onboarded_at.
      await Promise.all([loadDocuments(), load()]);
      return true;
    } catch {
      setError('Could not reach the server.');
      return false;
    } finally {
      setDeciding(false);
    }
  }

  useEffect(() => {
    load();
    loadDocuments();
    fetchCached('/api/users/lite')
      .then(setStaff)
      .catch(() => setStaff([]));
  }, [load, loadDocuments]);

  async function patch(body: Record<string, unknown>) {
    setError('');
    const response = await fetch(`/api/admin/partners/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      setError(errBody?.error || 'Could not save changes.');
      return false;
    }
    await load();
    return true;
  }

  async function handleCreateUser(event: FormEvent) {
    event.preventDefault();
    setError('');
    setIssuing(true);
    try {
      const response = await fetch(`/api/admin/partners/${id}/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(userForm)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || 'Could not create the login.');
        return;
      }
      setCredential({ username: body.user.username, password: body.tempPassword });
      setUserForm({ username: '', name: '', email: '', phone: '', role: 'partner-admin' });
      setShowUserForm(false);
      await load();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setIssuing(false);
    }
  }

  async function patchUser(userId: string, body: Record<string, unknown>) {
    setError('');
    const response = await fetch(`/api/admin/partners/${id}/users`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, ...body })
    });
    const resBody = await response.json().catch(() => null);
    if (!response.ok) {
      setError(resBody?.error || 'Could not update the login.');
      return;
    }
    if (resBody?.tempPassword) {
      setCredential({ username: resBody.record.username, password: resBody.tempPassword });
    }
    await load();
  }

  function startEdit() {
    if (!partner) return;
    setEdit({ ...partner });
    setEditing(true);
  }

  async function saveEdit() {
    const ok = await patch({
      company_name: edit.company_name,
      contact_person: edit.contact_person,
      email: edit.email,
      phone: edit.phone,
      address: edit.address,
      city: edit.city,
      state: edit.state,
      gst_number: edit.gst_number,
      departments: edit.departments,
      relationship_manager_id: edit.relationship_manager_id || '',
      notes: edit.notes,
      website: edit.website,
      pan_number: edit.pan_number,
      bank_account_name: edit.bank_account_name,
      bank_account_number: edit.bank_account_number,
      bank_ifsc_code: edit.bank_ifsc_code,
      bank_name: edit.bank_name,
      financial_details_scope: edit.financial_details_scope
    });
    if (ok) setEditing(false);
  }

  if (!partner) {
    return (
      <AppShell title="Partner" subtitle="Sales › partner management">
        <div className={pageStyles.actionsRow}>
          <PageBackButton fallbackRoute={allPartnersHref} />
        </div>
        {status === 'Loading...' ? <SkeletonDetail panels={3} pairs={6} withTopRow={false} /> : <div className={historyStyles.status}>{status}</div>}
      </AppShell>
    );
  }

  const departmentsText = partner.departments.length
    ? partner.departments.map((d) => PROJECT_DEPARTMENT_LABEL[d as keyof typeof PROJECT_DEPARTMENT_LABEL] ?? d).join(', ')
    : '';
  const initials = (partner.company_name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
  const statusTone = partner.status === 'active' ? pd.pillGood : partner.status === 'pending' ? pd.pillWarn : partner.status === 'suspended' ? pd.pillBad : pd.pillMuted;
  const fact = (label: string, value: ReactNode, mono = false) => (
    <div className={pd.fact}>
      <dt>{label}</dt>
      <dd className={mono ? pd.mono : undefined}>{value || <span className={pd.muted}>—</span>}</dd>
    </div>
  );

  return (
    <AppShell title={partner.company_name} subtitle={`Sales › partner ${partner.partner_code}`}>
      <div className={pd.topRow}>
        <PageBackButton fallbackRoute={allPartnersHref} />
      </div>

      {error && <div className={historyStyles.loginError}>{error}</div>}

      {credential && (
        <div className={pageStyles.credentialBox}>
          <strong>Temporary password for {credential.username}</strong>
          <p className={calcStyles.small}>
            Shown once. It has also been emailed, but copy it now in case delivery fails — the partner must change it on
            first sign-in.
          </p>
          <code>{credential.password}</code>{' '}
          <CommonButton size="sm" onClick={() => setCredential(null)}>Dismiss</CommonButton>
        </div>
      )}

      {/* Who this partner is, and what can be done to the record. */}
      <section className={pd.header}>
        <span className={pd.avatar} aria-hidden="true">{initials}</span>
        <div className={pd.headerText}>
          <div className={pd.nameRow}>
            <h2 className={pd.name}>{partner.company_name}</h2>
            <span className={pd.code}>{partner.partner_code}</span>
            <span className={`${pd.pill} ${statusTone}`}>{STATUS_LABEL[partner.status]}</span>
          </div>
          <div className={pd.meta}>
            RM: {partner.relationship_manager_name || 'Not assigned'}
            {departmentsText ? ` · ${departmentsText}` : ''}
            {[partner.city, partner.state].filter(Boolean).length ? ` · ${[partner.city, partner.state].filter(Boolean).join(', ')}` : ''}
          </div>
        </div>
        {canManageRecord && (
          <div className={pd.headerActions}>
            <CommonButton variant="primary" leadingIcon={<Pencil />} onClick={startEdit}>Edit details</CommonButton>
            {NEXT_STATUSES[partner.status].map((next) => (
              <CommonButton
                key={next}
                variant={next === 'active' ? 'secondary' : 'destructive'}
                onClick={() => patch({ status: next })}
                title={next === 'suspended' ? 'Takes effect immediately — every signed-in user of this partner is cut off on their next request. Nothing is deleted; reactivating restores access.' : undefined}
              >
                {next === 'active' ? 'Reactivate' : next === 'suspended' ? 'Suspend' : 'Mark inactive'}
              </CommonButton>
            ))}
          </div>
        )}
      </section>

      <div className={pd.tabRow}>
        <SegmentedToggle<'details' | 'approval' | 'logins'>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'details', label: 'Details' },
            { value: 'approval', label: 'Approval & documents' },
            ...(canManageRecord ? [{ value: 'logins' as const, label: `Portal logins (${users.length})` }] : [])
          ]}
        />
      </div>

      {tab === 'details' && (
        <div className={pd.cardGrid}>
          <section className={pd.card}>
            <h3 className={pd.cardTitle}>Contact</h3>
            <dl className={pd.facts}>
              {fact('Contact person', partner.contact_person)}
              {fact('Email', partner.email)}
              {fact('Phone', partner.phone)}
              {fact('Location', [partner.city, partner.state].filter(Boolean).join(', '))}
            </dl>
          </section>
          <section className={pd.card}>
            <h3 className={pd.cardTitle}>Business</h3>
            <dl className={pd.facts}>
              {fact('Partner code', partner.partner_code, true)}
              {fact('GST number', partner.gst_number, true)}
              {fact('Relationship manager', partner.relationship_manager_name || 'Not assigned')}
              {fact('Departments', departmentsText)}
              {fact('Website', partner.website)}
            </dl>
          </section>
          <section className={pd.card}>
            <h3 className={pd.cardTitle}>Financial</h3>
            <dl className={pd.facts}>
              {fact('PAN number', partner.pan_number, true)}
              {fact('Bank name', partner.bank_name)}
              {fact('Account holder', partner.bank_account_name)}
              {fact('Account number', partner.bank_account_number, true)}
              {fact('IFSC code', partner.bank_ifsc_code, true)}
              {fact('Managed by', partner.financial_details_scope === 'partner' ? 'Partner (their own portal login)' : 'Us (admin/RM only)')}
            </dl>
          </section>
          {partner.notes && (
            <section className={`${pd.card} ${pd.cardWide}`}>
              <h3 className={pd.cardTitle}>Internal notes</h3>
              <p className={pd.notes}>{partner.notes}</p>
              <span className={pd.muted}>Internal only — never shown in the partner portal.</span>
            </section>
          )}
        </div>
      )}

      {tab === 'approval' && (
        <PartnerApprovalPanel
          partner={partner}
          documents={documents}
          approval={approval}
          canManage={canManageRecord}
          uploading={uploading}
          deciding={deciding}
          onUpload={uploadForPartner}
          onDecide={decide}
        />
      )}

      {tab === 'logins' && canManageRecord && (
        <section className={pd.card}>
          <div className={pd.cardHead}>
            <h3 className={pd.cardTitle}>Portal logins</h3>
            <CommonButton variant="primary" size="sm" leadingIcon={<Plus />} onClick={() => setShowUserForm(true)}>Create portal login</CommonButton>
          </div>
          <div className={historyStyles.tableWrap}>
            <table className={historyStyles.table}>
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last sign-in</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className={pageStyles.codeCell}>{u.username}</td>
                    <td>{u.name}</td>
                    <td>{u.email || <span className={pageStyles.muted}>-</span>}</td>
                    <td>{PARTNER_ROLE_LABEL[u.role] ?? u.role}</td>
                    <td>
                      <span className={`${historyStyles.statusPill} ${u.status === 'active' ? historyStyles.statusPillActive : historyStyles.statusPillInactive}`}>
                        {u.status === 'active' ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td>
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : <span className={pageStyles.muted}>{u.mustChangePassword ? 'Never — setup pending' : 'Never'}</span>}
                    </td>
                    <td>
                      <RowActions
                        label={`Login actions for ${u.username || u.id}`}
                        actions={[
                          {
                            key: 'toggle',
                            label: u.status === 'active' ? 'Disable login' : 'Enable login',
                            icon: u.status === 'active' ? <UserX /> : <UserCheck />,
                            destructive: u.status === 'active',
                            onClick: () => patchUser(u.id, { status: u.status === 'active' ? 'inactive' : 'active' })
                          },
                          { key: 'reset', label: 'Reset password', icon: <KeyRound />, onClick: () => patchUser(u.id, { resetPassword: true }) }
                        ]}
                      />
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={7} className={pageStyles.muted}>No logins yet — this partner cannot sign in.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ---------- Edit details ---------- */}
      {editing && (
        <Modal
          title="Edit partner details"
          ariaLabel="Edit partner details"
          size="wide"
          onClose={() => setEditing(false)}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setEditing(false)}>Cancel</CommonButton>
              <CommonButton variant="primary" onClick={saveEdit}>Save changes</CommonButton>
            </>
          }
        >
          <div className={pd.formStack}>
            <h4 className={pd.formSection}>Contact</h4>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Company name</label>
                <input className={calcStyles.formControl} value={edit.company_name ?? ''} onChange={(e) => setEdit({ ...edit, company_name: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Contact person</label>
                <input className={calcStyles.formControl} value={edit.contact_person ?? ''} onChange={(e) => setEdit({ ...edit, contact_person: e.target.value })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Email</label>
                <input className={calcStyles.formControl} value={edit.email ?? ''} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Phone</label>
                <input className={calcStyles.formControl} value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <StateCitySelect
                state={edit.state ?? ''}
                city={edit.city ?? ''}
                onChange={(patch) => setEdit((prev) => ({ ...prev, ...patch }))}
                idPrefix="partnerEdit"
              />
            </div>

            <h4 className={pd.formSection}>Business</h4>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>GST number</label>
                <input className={calcStyles.formControl} value={edit.gst_number ?? ''} onChange={(e) => setEdit({ ...edit, gst_number: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Relationship manager</label>
                <Select value={edit.relationship_manager_id ?? ''} onChange={(e) => setEdit({ ...edit, relationship_manager_id: e.target.value })}>
                  <option value="">Not assigned</option>
                  {staff.map((u) => (
                    <option key={u.id} value={u.id}>{u.name || u.username}</option>
                  ))}
                </Select>
              </div>
            </div>
            <div className={calcStyles.field}>
              <span className={calcStyles.label}>Departments</span>
              <div className={pd.chips}>
                {PROJECT_DEPARTMENTS.map((d) => {
                  const on = (edit.departments ?? []).includes(d);
                  return (
                    <label key={d} className={`${pd.chip} ${on ? pd.chipOn : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          const current = edit.departments ?? [];
                          setEdit({ ...edit, departments: current.includes(d) ? current.filter((x) => x !== d) : [...current, d] });
                        }}
                      />
                      {PROJECT_DEPARTMENT_LABEL[d]}
                    </label>
                  );
                })}
              </div>
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Internal notes</label>
              <textarea className={calcStyles.formControl} rows={3} value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
              <span className={calcStyles.small}>Internal only — never shown in the partner portal.</span>
            </div>

            <h4 className={pd.formSection}>Financial</h4>
            {/* Always editable here regardless of scope — this screen is "our
                side". The checkbox only decides whether the PARTNER ALSO gets
                to see/edit these on their own portal login. */}
            <label className={pd.checkRow}>
              <input
                type="checkbox"
                checked={edit.financial_details_scope === 'partner'}
                onChange={(e) => setEdit({ ...edit, financial_details_scope: e.target.checked ? 'partner' : 'internal' })}
              />
              Partner can also fill in their own PAN number, bank details &amp; website
            </label>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Website</label>
                <input className={calcStyles.formControl} value={edit.website ?? ''} onChange={(e) => setEdit({ ...edit, website: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>PAN number</label>
                <input className={calcStyles.formControl} value={edit.pan_number ?? ''} onChange={(e) => setEdit({ ...edit, pan_number: e.target.value.toUpperCase() })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Bank name</label>
                <input className={calcStyles.formControl} value={edit.bank_name ?? ''} onChange={(e) => setEdit({ ...edit, bank_name: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Account holder name</label>
                <input className={calcStyles.formControl} value={edit.bank_account_name ?? ''} onChange={(e) => setEdit({ ...edit, bank_account_name: e.target.value })} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Account number</label>
                <input className={calcStyles.formControl} value={edit.bank_account_number ?? ''} onChange={(e) => setEdit({ ...edit, bank_account_number: e.target.value })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>IFSC code</label>
                <input className={calcStyles.formControl} value={edit.bank_ifsc_code ?? ''} onChange={(e) => setEdit({ ...edit, bank_ifsc_code: e.target.value.toUpperCase() })} />
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* ---------- Create portal login ---------- */}
      {showUserForm && canManageRecord && (
        <Modal
          title="Create portal login"
          ariaLabel="Create a portal login"
          onClose={() => setShowUserForm(false)}
          dismissible={!issuing}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowUserForm(false)} disabled={issuing}>Cancel</CommonButton>
              <CommonButton type="submit" form="partner-user-form" variant="primary" loading={issuing} loadingLabel="Creating...">Create login</CommonButton>
            </>
          }
        >
          <form id="partner-user-form" onSubmit={handleCreateUser} className={pd.formStack}>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="puUsername">Username *</label>
                <input id="puUsername" className={calcStyles.formControl} value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} required autoFocus />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="puName">Full name *</label>
                <input id="puName" className={calcStyles.formControl} value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} required />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="puEmail">Email *</label>
                <input id="puEmail" type="email" className={calcStyles.formControl} value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} required />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="puPhone">Phone</label>
                <input id="puPhone" className={calcStyles.formControl} value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} />
              </div>
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="puRole">Role</label>
              <Select id="puRole" value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}>
                {PARTNER_ROLE_KEYS.map((r) => (
                  <option key={r} value={r}>{PARTNER_ROLE_LABEL[r]}</option>
                ))}
              </Select>
            </div>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
