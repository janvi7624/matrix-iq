'use client';

import { FormEvent, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ProjectPriority, ProjectRecord } from '@/lib/types';
import { todayDateInputValue } from '@/lib/dateHelpers';
import { isTechnicalRole } from '@/lib/technicalRoles';
import { findClosestClient } from '@/lib/clientSimilarity';
import { clientContactIssue } from '@/lib/clientContact';
import { ArrowRight } from 'lucide-react';
import CommonButton from './CommonButton';
import PhoneInput from './PhoneInput';
import ProjectSourceField from './ProjectSourceField';
import ProjectIntakeFields, { EMPTY_PROJECT_INTAKE, ProjectIntakeValues, ProjectLocationFields } from './ProjectIntakeFields';
import ProjectLeadField from './ProjectLeadField';
import OpportunityTypeField from './OpportunityTypeField';
import ProjectDepartmentField from './ProjectDepartmentField';
import { useProjectLeads } from './useProjectLeads';
import { OpportunityType, nextLeadOnTypeChange } from '@/lib/projectLeadOptions';
import { DepartmentAmounts, ProjectDepartment, sumDepartmentAmounts } from '@/lib/projectDepartmentOptions';
import { departmentProductsError, type DepartmentProducts } from '@/lib/projectDepartmentProducts';
import { useToast } from './ToastProvider';
import PersonPicker, { PersonPickerOption } from './PersonPicker';
import notifyStyles from './notify.module.css';
import calcStyles from '../calculator.module.css';
import { fetchCached, invalidateProjectCaches, OPTIONS_TTL_MS } from '@/lib/fetchCached';
import Select from './Select';

// Same field set and same POST /api/projects call as components/ProjectsView.tsx's
// own "+ New Project" form (its EMPTY_FORM/handleCreate) — one implementation
// of "create a project," reused here so every project selector across the app
// (Quotation, Site Visit, Demo, Travel, Marketing) can offer "+ Add New
// Project" without duplicating creation/validation logic.
interface ProjectCreateForm {
  clientName: string;
  company: string;
  contactPerson: string;
  altContactPhone: string;
  phone: string;
  email: string;
  address: string;
  salesPersonId: string;
  technicalPersonIds: string[];
  projectLeadId: string;
  opportunityType: OpportunityType | '';
  source: string;
  priority: ProjectPriority;
  expectedClosingDate: string;
  remarks: string;
  approxPrice: string;
  // Which team delivers the deal. POST /api/projects requires it on every
  // new project, so a dialog without it could not create one at all.
  departments: ProjectDepartment[];
  departmentAmounts: DepartmentAmounts;
  departmentProducts: DepartmentProducts;
}

// The intake fields are part of this form too, not just the Projects page
// one: the server requires a referral name for a Referral and a reference
// number for a GeM / Tender, so offering those sources without these boxes
// would make the dialog impossible to submit.
type QuickCreateForm = ProjectCreateForm & ProjectIntakeValues;

const EMPTY_FORM: QuickCreateForm = {
  clientName: '', company: '', contactPerson: '', altContactPhone: '', phone: '', email: '', address: '',
  salesPersonId: '', technicalPersonIds: [], projectLeadId: '', opportunityType: '', source: '', priority: 'medium', expectedClosingDate: '', remarks: '', approxPrice: '',
  departments: [], departmentAmounts: {}, departmentProducts: {},
  ...EMPTY_PROJECT_INTAKE
};

// Opportunity Type + Department + Project Lead / Mentor. A component of its own (rather than
// inline in the provider) so the leads list is only fetched when the dialog is
// actually open — the provider itself is mounted on every page.
function LeadFields({ form, setForm }: { form: QuickCreateForm; setForm: React.Dispatch<React.SetStateAction<QuickCreateForm>> }) {
  const leads = useProjectLeads();
  // Once the lead is picked by hand, changing the type no longer moves it.
  // Local state, so it resets each time the dialog opens (this unmounts on close).
  const [leadTouched, setLeadTouched] = useState(false);
  return (
    <>
      <div className={calcStyles.field}>
        <label className={calcStyles.label}>Opportunity Type *</label>
        <OpportunityTypeField
          required
          disabled={!leads}
          value={form.opportunityType}
          onChange={(type) => setForm((f) => ({ ...f, opportunityType: type, projectLeadId: nextLeadOnTypeChange(f.projectLeadId, leadTouched, type, leads || []) }))}
        />
      </div>
      <div className={calcStyles.field}>
        <label className={calcStyles.label}>Department *</label>
        <ProjectDepartmentField
          departments={form.departments}
          amounts={form.departmentAmounts}
          products={form.departmentProducts}
          onProductsChange={(departmentProducts) => setForm((f) => ({ ...f, departmentProducts }))}
          onChange={(departments, departmentAmounts) =>
            setForm((f) => ({
              ...f,
              departments,
              departmentAmounts,
              // With a split entered, the project's Approx. Price IS the sum of
              // the parts — written straight back so the two can never be saved
              // as different numbers. Same rule as the Projects page form.
              approxPrice: departments.length > 1 ? String(sumDepartmentAmounts(departmentAmounts) || '') : f.approxPrice
            }))
          }
        />
        <span className={calcStyles.lockedHint}>
          Tick every team working this deal, then the products the client wants (from Product Manager; Other for anything not listed).
        </span>
      </div>
      <div className={calcStyles.field}>
        <label className={calcStyles.label}>Project Lead / Mentor *</label>
        <ProjectLeadField required value={form.projectLeadId} onChange={(v) => { setLeadTouched(true); setForm((f) => ({ ...f, projectLeadId: v })); }} />
        <span className={calcStyles.lockedHint}>Pre-filled from the type (Distribution: Manoj Menon, Project: Pankaj Sharma) — change if needed.</span>
      </div>
    </>
  );
}

interface PendingCreate {
  prefill: Partial<ProjectCreateForm>;
  resolve: (project: ProjectRecord | null) => void;
}

const ProjectQuickCreateContext = createContext<((prefill?: Partial<ProjectCreateForm>) => Promise<ProjectRecord | null>) | null>(null);

export function ProjectQuickCreateProvider({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const [pending, setPending] = useState<PendingCreate | null>(null);
  const [form, setForm] = useState<QuickCreateForm>(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [assignableUsers, setAssignableUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [technicalRoster, setTechnicalRoster] = useState<PersonPickerOption[]>([]);
  const [viewer, setViewer] = useState<{ role: string; isPrivileged: boolean } | null>(null);
  const [existingProjects, setExistingProjects] = useState<ProjectRecord[]>([]);

  // The Sales person picker follows the same rule as POST /api/projects:
  // privileged → anyone, defaults to self; technical staff → a sales person
  // is required (they own the project); everyone else → no picker, the
  // project is always their own. Re-resolved on every open since this
  // provider outlives a logout/login as someone else.
  useEffect(() => {
    if (!pending) return;
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((me: { role?: string; isPrivileged?: boolean } | null) => {
        const next = me ? { role: me.role || '', isPrivileged: !!me.isPrivileged } : null;
        setViewer(next);
        if (!next || (!next.isPrivileged && !isTechnicalRole(next.role))) return [];
        // Sales team only for every creator, privileged included — the person
        // picked here owns the project. Same rule as ProjectsView's form and
        // as the server enforces in app/api/projects/route.ts.
        return fetch('/api/users/list?scope=sales').then((r) => (r.ok ? r.json() : []));
      })
      .then((users: { id: string; username: string; name: string }[]) => setAssignableUsers(users))
      .catch(() => setAssignableUsers([]));
  }, [pending]);

  // Technical Person(s) — mandatory for everyone except a technical creator
  // (they ARE the technical person, see app/api/projects/route.ts).
  useEffect(() => {
    if (!pending) return;
    fetchCached('/api/technical-roster')
      .then((rows: PersonPickerOption[]) => setTechnicalRoster(rows))
      .catch(() => setTechnicalRoster([]));
  }, [pending]);

  // For the live "are you talking about this client?" nudge below — same
  // full list components/ui/ProjectSelect.tsx already fetches for its own
  // dropdown, re-fetched here since this dialog is a standalone context
  // provider with no access to that instance's state.
  useEffect(() => {
    if (!pending) return;
    // Normally a cache hit: ProjectSelect, which is what opens this dialog,
    // has already read the same list for its own dropdown. The re-fetch this
    // comment describes is now free.
    fetchCached('/api/projects', OPTIONS_TTL_MS)
      .then(setExistingProjects)
      .catch(() => setExistingProjects([]));
  }, [pending]);

  const isTechnicalCreator = !!viewer && !viewer.isPrivileged && isTechnicalRole(viewer.role);

  // Suggestion only — never blocks Create. Resolving with the matched
  // existing record via `close()` short-circuits the rest of this form
  // exactly like a normal successful creation would, from the caller's side.
  const possibleDuplicate = useMemo(
    () => findClosestClient(
      form.clientName,
      form.company,
      existingProjects.map((p) => ({ id: p.id, clientName: p.client_name, company: p.company }))
    ),
    [form.clientName, form.company, existingProjects]
  );

  const open = useCallback((prefill?: Partial<ProjectCreateForm>) => {
    return new Promise<ProjectRecord | null>((resolve) => {
      setForm({ ...EMPTY_FORM, ...prefill });
      setPending({ prefill: prefill || {}, resolve });
    });
  }, []);

  function close(project: ProjectRecord | null) {
    pending?.resolve(project);
    setPending(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.clientName.trim() && !form.company.trim()) {
      toast.error('Client name or company is required.');
      return;
    }
    const contactIssue = clientContactIssue(form.phone, form.email);
    if (contactIssue) {
      toast.error(contactIssue);
      return;
    }
    if (!form.projectName.trim()) {
      toast.error('Project Name is required.');
      return;
    }
    if (!form.projectBrief.trim()) {
      toast.error('Project Brief is required — a line or two on what the client needs.');
      return;
    }
    if (!form.source.trim()) {
      toast.error('Source is required.');
      return;
    }
    const priceNum = Number(form.approxPrice);
    if (!form.approxPrice.trim() || !Number.isFinite(priceNum) || priceNum <= 0) {
      toast.error('Approx. Project Price is required and must be a positive number.');
      return;
    }
    if (isTechnicalCreator && !form.salesPersonId) {
      toast.error('Select the sales person this project is for.');
      return;
    }
    if (!form.opportunityType) {
      toast.error('Opportunity Type is required.');
      return;
    }
    if (!form.projectLeadId) {
      toast.error('Project Lead / Mentor is required.');
      return;
    }
    if (form.departments.length > 1 && form.departments.some((d) => !form.departmentAmounts[d])) {
      toast.error('Enter an approx. value for each department on a multi-department project.');
      return;
    }
    if (!form.departments.length) {
      toast.error('Department is required — AI, AV, Robotics, or a combination.');
      return;
    }
    const productError = departmentProductsError(form.departmentProducts, form.departments);
    if (productError) {
      toast.error(productError);
      return;
    }
    if (!isTechnicalCreator && !form.technicalPersonIds.length) {
      toast.error('Technical Person is required — pick at least one.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, assignedTechnicalPersonIds: form.technicalPersonIds })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(body?.error || 'Could not create this project. Please try again.');
        return;
      }
      // A new project has to appear in every picker at once, so the cached
      // copy they share goes rather than ageing out over the next minute.
      invalidateProjectCaches();
      const { warning, ...project } = body as ProjectRecord & { warning?: string };
      // `warning`: created, but the technical creator couldn't be added as
      // its technical person — say so rather than claim they were.
      if (warning) {
        toast.error(warning);
      } else if (isTechnicalCreator) {
        const salesPerson = assignableUsers.find((u) => u.id === form.salesPersonId);
        toast.success(`Project created for ${salesPerson ? salesPerson.name || salesPerson.username : 'the sales person'} — you're its technical person.`);
      } else if (form.technicalPersonIds.length) {
        const names = form.technicalPersonIds.map((id) => technicalRoster.find((p) => p.id === id)?.name).filter(Boolean);
        toast.success(`Project created — pending approval of ${names.join(', ') || 'the technical person'}.`);
      } else {
        toast.success('Project created.');
      }
      close(project);
    } catch {
      toast.error('Could not create this project. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <ProjectQuickCreateContext.Provider value={open}>
      {children}
      {pending && (
        /* overlayStacked, not plain overlay: this dialog is almost always
           opened FROM another pop-up — the "+ Add New Project" option inside
           a ProjectSelect that itself sits in a Modal (New interior design,
           Log Call, New quotation...). Both overlays otherwise carry the same
           --mx-z-modal (1100), and Modal renders through createPortal into
           <body>, so it is appended LAST and wins the tie — Add New Project
           opened behind the dialog that asked for it.
           NOT .overlayTop (--mx-z-confirm, 1250): that layer is above
           --mx-z-dropdown, and this dialog is a FORM whose own <Select>
           menus portal to <body> at 1200 — they would have opened behind its
           own scrim. --mx-z-modal-stacked (1150) sits between the two. */
        <div className={`${notifyStyles.overlay} ${notifyStyles.overlayStacked}`} role="presentation" onClick={() => close(null)}>
          <div className={notifyStyles.wideCard} role="dialog" aria-modal="true" aria-label="Add New Project" onClick={(e) => e.stopPropagation()}>
            <div className={notifyStyles.confirmTitle}>Add New Project</div>
            <form onSubmit={handleSubmit}>
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Client Representative Name</label>
                  <input className={calcStyles.formControl} value={form.clientName} onChange={(e) => setForm((f) => ({ ...f, clientName: e.target.value }))} />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Company</label>
                  <input className={calcStyles.formControl} value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} />
                </div>
              </div>
              {possibleDuplicate && (
                <div className={calcStyles.duplicateSuggestion}>
                  <span>
                    Are you talking about <strong>{possibleDuplicate.project.clientName || possibleDuplicate.project.company}</strong>
                    {possibleDuplicate.project.company && possibleDuplicate.project.clientName ? ` — ${possibleDuplicate.project.company}` : ''}? A project for them already exists.
                  </span>
                  <CommonButton
                    variant="link"
                    size="sm"
                    trailingIcon={<ArrowRight />}
                    onClick={() => {
                      const existing = existingProjects.find((p) => p.id === possibleDuplicate.project.id);
                      if (existing) close(existing);
                    }}
                  >
                    Use this project instead
                  </CommonButton>
                </div>
              )}
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Phone</label>
                  <PhoneInput value={form.phone} onChange={(v) => setForm((f) => ({ ...f, phone: v }))} />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Email</label>
                  <input type="email" className={calcStyles.formControl} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Address</label>
                  <input className={calcStyles.formControl} value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
                </div>
              </div>
              {/* Project name and where the client is — right after Address. */}
              <ProjectLocationFields values={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Alternate Contact Name (optional)</label>
                  <input className={calcStyles.formControl} value={form.contactPerson} onChange={(e) => setForm((f) => ({ ...f, contactPerson: e.target.value }))} />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Alternate Contact Phone (optional)</label>
                  <PhoneInput value={form.altContactPhone} onChange={(v) => setForm((f) => ({ ...f, altContactPhone: v }))} />
                </div>
              </div>
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                {viewer?.isPrivileged && (
                  <div className={calcStyles.field}>
                    <label className={calcStyles.label}>Sales person</label>
                    <Select value={form.salesPersonId} onChange={(e) => setForm((f) => ({ ...f, salesPersonId: e.target.value }))}>
                      <option value="">Defaults to you</option>
                      {assignableUsers.map((u) => (
                        <option key={u.id} value={u.id}>{u.name || u.username}</option>
                      ))}
                    </Select>
                  </div>
                )}
                {isTechnicalCreator && (
                  <div className={calcStyles.field}>
                    <label className={calcStyles.label}>Sales person *</label>
                    <Select required value={form.salesPersonId} onChange={(e) => setForm((f) => ({ ...f, salesPersonId: e.target.value }))}>
                      <option value="">Select the sales person</option>
                      {assignableUsers.map((u) => (
                        <option key={u.id} value={u.id}>{u.name || u.username}</option>
                      ))}
                    </Select>
                    <span className={calcStyles.lockedHint}>The project will be theirs — you&apos;ll be added as its technical person.</span>
                  </div>
                )}
                <LeadFields form={form} setForm={setForm} />
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Source *</label>
                  <ProjectSourceField required value={form.source} onChange={(v) => setForm((f) => ({ ...f, source: v }))} />
                </div>
              </div>
              {!isTechnicalCreator && (
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Technical Person(s) *</label>
                  <PersonPicker
                    multiple
                    options={technicalRoster}
                    selectedIds={form.technicalPersonIds}
                    onChange={(ids) => setForm((f) => ({ ...f, technicalPersonIds: ids }))}
                    placeholder="Search technical staff…"
                  />
                  <span className={calcStyles.lockedHint}>
                    Each person picked gets their own approval request — the project is created now either way.
                  </span>
                </div>
              )}
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <ProjectIntakeFields
                  source={form.source}
                  values={form}
                  onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                />
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Priority</label>
                  <Select value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as ProjectPriority }))}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </Select>
                </div>
              </div>
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Expected closing date</label>
                  <input type="date" className={calcStyles.formControl} min={todayDateInputValue()} value={form.expectedClosingDate} onChange={(e) => setForm((f) => ({ ...f, expectedClosingDate: e.target.value }))} />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Approx. Project Price (₹) *</label>
                  <input type="number" min={1} step="0.01" className={calcStyles.formControl} placeholder="e.g. 1250000" value={form.approxPrice} onChange={(e) => setForm((f) => ({ ...f, approxPrice: e.target.value }))} />
                </div>
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Remarks</label>
                <textarea className={calcStyles.formControl} rows={2} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
              </div>
              <div className={`${notifyStyles.confirmActions} ${notifyStyles.confirmActionsSpaced}`}>
                <CommonButton onClick={() => close(null)}>Cancel</CommonButton>
                <CommonButton type="submit" variant="primary" loading={creating} loadingLabel="Creating...">Create Project</CommonButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </ProjectQuickCreateContext.Provider>
  );
}

// await openProjectQuickCreate({ clientName: '...' }) resolves with the new
// ProjectRecord on success, or null if the user cancels.
export function useProjectQuickCreate() {
  const open = useContext(ProjectQuickCreateContext);
  if (!open) throw new Error('useProjectQuickCreate must be used within a ProjectQuickCreateProvider');
  return open;
}
