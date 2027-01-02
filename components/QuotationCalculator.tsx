'use client';
import { normalizeTermsChoice, standardTerms } from '@/lib/quotationTerms';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Bot, Building2, Check, History, Cable, Camera, ChevronLeft, Info, ChevronRight, FileSignature, LayoutDashboard, PhoneCall, Video, Layers, Monitor, Package, PanelTop, Plus, Presentation, ScanFace, Send, Sparkles, SquarePen, Tv, User } from 'lucide-react';
import ChoiceCards, { ChoiceOption, StepLabel } from './ui/ChoiceCards';
import Link from '@/components/ui/AppLink';
import { useRouter, useSearchParams } from 'next/navigation';
import { composeQuote } from '@/lib/calculations';
import { generateQuotationPdf } from '@/lib/pdf';
import { computeQuotationPrefix, generateDraftQuotationNumber, isDraftQuotationNumber, refreshDraftQuotationNumber } from '@/lib/quotationNumber';
import { seriesPrefix } from '@/lib/numberSeries';
import { AvProjectType, CartItem, CostInputs, CustomProduct, Discount, DomainKey, DomainResult, LineItem, ProjectRecord, PublicAppConfig, QuotationDetails, QuotationRecord, UserRole } from '@/lib/types';
import { getRoomSuggestions } from '@/lib/roomSuggestions';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { DOMAIN_DISPLAY_NAME } from '@/lib/domainLabels';
import { STAGE_LABEL as PROJECT_STAGE_LABEL } from '@/lib/projectStages';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StandeeEstimator from './estimators/StandeeEstimator';
import LedEstimator, { LedModelPreset } from './estimators/LedEstimator';
import ConferenceEstimator, { ModelPreset } from './estimators/ConferenceEstimator';
import InteractivePanelEstimator from './estimators/InteractivePanelEstimator';
import CablesEstimator from './estimators/CablesEstimator';
import RoboticsEstimator from './estimators/RoboticsEstimator';
import AiAnalyticsEstimator from './estimators/AiAnalyticsEstimator';
import SiEstimator from './estimators/SiEstimator';
import VisitIqEstimator from './estimators/VisitIqEstimator';
import { MeetIqEstimator, NtalkEstimator } from './estimators/AiServicesEstimators';
import { MatrixIqEstimator } from './estimators/MatrixIqEstimator';
import { buildOverrideMap, CatalogOverrideRow, OverrideMap } from '@/lib/catalogOverrides';
import QuotationDetailsForm from './QuotationDetailsForm';
import { TeamMemberOption } from './ui/TeamMemberSelect';
import { canActOnBehalf } from '@/lib/quotationOnBehalfAccess';
import { isTechnicalRole } from '@/lib/technicalRoles';
import CostInputsSection from './CostInputsSection';
import CartList from './CartList';
import DiscountsList from './DiscountsList';
import CustomProductsList from './CustomProductsList';
import SummaryPanel from './SummaryPanel';
import { useToast } from './ui/ToastProvider';
import ProjectSelect from './ui/ProjectSelect';
import QuotationProposalForm from './QuotationProposalForm';
import { EMPTY_PROPOSAL, ProposalDetails } from '@/lib/quotationProposal';
import { ROLE_LABELS, ROLE_PILL_CLASS } from './quotationRoles';
import styles from './calculator.module.css';
import historyStyles from './quotationHistory.module.css';
import pro from './quotePro.module.css';
import { fetchCached, OPTIONS_TTL_MS, invalidateProjectCaches } from '@/lib/fetchCached';
import Select from '@/components/ui/Select';
import { useOrgBranding } from '@/lib/shellDataStore';
import { draftKey, formatDraftTime, readDraft, StoredDraft, useDraftAutosave } from '@/lib/formDraft';
import { nextRowId, QUOTATION_DRAFT_DAYS, QUOTATION_DRAFT_FORM, QuotationDraft, quotationDraftSlot } from '@/lib/quotationDraft';
import { EstimatorMemoryContext } from './estimators/useEstimatorState';
import { ProductCatalogContext, useProductCatalog } from './ui/useProductCatalog';
import { quotableProducts } from '@/lib/catalogBase';
import DraftNotice from './DraftNotice';
import { SkeletonForm } from './ui/Skeleton';
import { useConfirm } from './ui/ConfirmDialog';

const DEFAULT_COST_INPUTS: CostInputs = { installationCost: 0, fabricationCost: 0, scaffoldingCost: 0, markupPercent: 0 };

// Presented as 3 guided steps instead of one long scrolling form — a sales
// rep always knows exactly where they are and what's left to do.
const WIZARD_STEPS = [
  { icon: <Package size={18} />, label: 'Build the Quote' },
  { icon: <User size={18} />, label: 'Client Details' },
  { icon: <Send size={18} />, label: 'Review & Send' }
];


export interface CurrentUser {
  id: string;
  username: string;
  name: string;
  phone: string;
  email: string;
  role: UserRole;
}

// companyPrefix is '' until the organization's settings have loaded.
function defaultDetails(currentUser: CurrentUser, companyPrefix = ''): QuotationDetails {
  return {
    quotationNumber: generateDraftQuotationNumber(companyPrefix, computeQuotationPrefix([])),
    preparedBy: currentUser.name,
    preparedByPhone: currentUser.phone,
    preparedByEmail: currentUser.email,
    preparedByUserId: currentUser.id,
    clientName: '',
    clientCompany: '',
    clientEmail: '',
    clientPhone: '',
    clientAddress: '',
    projectVertical: '',
    validityDays: 7,
    freightIncluded: false,
    installationIncluded: false,
    deliveryPeriod: '',
    warrantyTerms: '',
    terms: { excluded: [], custom: [] }
  };
}

function preparedByFields(member: { id: string; name: string; phone: string; email: string }): Pick<QuotationDetails, 'preparedBy' | 'preparedByPhone' | 'preparedByEmail' | 'preparedByUserId'> {
  return { preparedBy: member.name, preparedByPhone: member.phone, preparedByEmail: member.email, preparedByUserId: member.id };
}

const TECHNICAL_ON_BEHALF_HINT = "Defaults to the project's sales person — pick yourself to issue it in your own name.";

interface QuotationCalculatorProps {
  currentUser: CurrentUser;
  // Whether this viewer may change the numbers that set profit margin.
  // Resolved by canEditQuotationPricing (lib/permissions.ts) from the role's
  // quotation.manage bit, which Sales now holds — so this is no longer the
  // same thing as isPrivileged below, and a plain sales rep CAN discount.
  //
  // What it actually gates, verified: the discount list (DiscountsList),
  // custom-product prices (CustomProductsList) and the AI estimator's AMC %
  // and custom-bundle pricing. NOT Markup % — the comment here used to claim
  // that too, but CostInputsSection takes no canEdit prop and its Markup %
  // input has never been disabled for anyone.
  canEditPricing: boolean;
  // Role Management's isPrivileged flag (same value proxy.ts checks for the
  // /quotation-history admin-only route) — kept separate from canEditPricing
  // since they're different permissions that only happen to share a default;
  // an admin can toggle one without the other via Role Management.
  isPrivileged: boolean;
  /** Renders without its own AppShell/Sidebar — for hosting inside a tabbed
      parent page (see components/QuotationsView.tsx) instead of as its own route. */
  embedded?: boolean;
}

interface ContentProps extends QuotationCalculatorProps {
  /** Where this quotation is auto-saved, and what was found there on opening. */
  autosaveKey: string;
  draft: StoredDraft<QuotationDraft> | null;
  onStartFresh: () => void;
}

function QuotationCalculatorContent({ currentUser, canEditPricing, isPrivileged, embedded, autosaveKey, draft, onStartFresh }: ContentProps) {
  const restored = draft?.data;
  const confirm = useConfirm();
  const router = useRouter();
  // The organization's logo/letterhead for the quotation PDF.
  const branding = useOrgBranding();
  const searchParams = useSearchParams();
  // Nothing is pre-selected — on login and again after every "Add to Quote",
  // the domain/product-type pickers start blank so a sales rep always has to
  // make an explicit choice for the next product, instead of a leftover
  // selection looking like it's still pending or getting added twice.
  const [domain, setDomain] = useState<DomainKey | ''>((restored?.domain ?? '') as DomainKey | '');
  const [avProjectType, setAvProjectType] = useState<AvProjectType | ''>((restored?.avProjectType ?? '') as AvProjectType | '');
  // AI department products. VisitIQ keeps its own domain key ('visitiq') so
  // saved quotations and numbering are unchanged; the rest quote under 'ai'.
  const [aiProduct, setAiProduct] = useState<AiProduct | ''>((restored?.aiProduct ?? '') as AiProduct | '');
  const [costInputs, setCostInputs] = useState<CostInputs>(restored?.costInputs ?? DEFAULT_COST_INPUTS);
  const [details, setDetails] = useState<QuotationDetails>(() => {
    const blank = defaultDetails(currentUser);
    if (!restored) return blank;
    return { ...blank, ...restored.details, quotationNumber: '' };
  });
  const [cartItems, setCartItems] = useState<CartItem[]>(restored?.cartItems ?? []);
  const [discounts, setDiscounts] = useState<Discount[]>(restored?.discounts ?? []);
  const [customProducts, setCustomProducts] = useState<CustomProduct[]>(restored?.customProducts ?? []);
  const [activeResult, setActiveResult] = useState<DomainResult | null>(restored?.activeResult ?? null);
  const [logStatus, setLogStatus] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [roomSeats, setRoomSeats] = useState(restored?.roomSeats ?? 10);
  const [interactivePanelPreset, setInteractivePanelPreset] = useState<ModelPreset | null>(null);
  const [conferencePreset, setConferencePreset] = useState<ModelPreset | null>(null);
  const [cablesPreset, setCablesPreset] = useState<ModelPreset | null>(null);
  const [ledPreset, setLedPreset] = useState<LedModelPreset | null>(null);
  const [productCatalog, setProductCatalog] = useState<{ id: string; name: string }[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectId, setProjectId] = useState(restored?.projectId ?? (searchParams.get('projectId') || ''));
  const [savedQuotation, setSavedQuotation] = useState<{ id: string; quotation_number: string } | null>(null);
  const [movingToDemo, setMovingToDemo] = useState(false);
  const [publicConfig, setPublicConfig] = useState<PublicAppConfig | null>(null);
  // What this organization's quotation numbers start with; '' until the settings load.
  const companyPrefix = publicConfig ? seriesPrefix(publicConfig, 'quotation') : '';
  const [overrides, setOverrides] = useState<OverrideMap>(new Map());
  const [overridesLoaded, setOverridesLoaded] = useState(false);

  const reviseId = searchParams.get('reviseId') || '';
  const [revisingFrom, setRevisingFrom] = useState<{ id: string; quotationNumber: string } | null>(restored?.revisingFrom ?? null);
  const [revisionReason, setRevisionReason] = useState(restored?.revisionReason ?? '');

  const toast = useToast();
  const [wizardStep, setWizardStep] = useState(restored?.wizardStep ?? 0);
  const [stepError, setStepError] = useState('');
  // Purely a UX affordance — collapses the standard-catalog picker out of the
  // way for a custom-only quote. Never gates saving: cartItems and
  // customProducts both always count toward "has at least one product," and
  // switching back to Standard (or just expanding the collapsed catalog
  // section) never clears anything, so mixed quotations keep working.
  const [quotationMode, setQuotationMode] = useState<'standard' | 'custom' | 'proposal'>(restored?.quotationMode ?? 'standard');
  // Project / Tender Proposal — the third quotation mode (lib/quotationProposal.ts).
  // Its own state, separate from cartItems/customProducts: a proposal never
  // prices line items, it records the bid's commercial terms instead.
  const [proposalValue, setProposalValue] = useState<ProposalDetails>(restored ? { ...EMPTY_PROPOSAL, ...restored.proposalValue } : EMPTY_PROPOSAL);

  // Settings of the product being configured (see useEstimatorState).
  const [estimatorValues, setEstimatorValues] = useState<Record<string, unknown>>(restored?.estimators ?? {});
  const rememberEstimator = useCallback((key: string, value: unknown) => setEstimatorValues((prev) => ({ ...prev, [key]: value })), []);
  const estimatorMemory = useMemo(() => ({ values: estimatorValues, remember: rememberEstimator }), [estimatorValues, rememberEstimator]);
  // The organization's own product list. The calculators open once it and the
  // overrides are in: they start on its first product, and remembered settings
  // can name an admin-added one.
  const { catalog, loaded: catalogLoaded, failed: catalogFailed, reload: reloadCatalog } = useProductCatalog();
  const estimatorsReady = overridesLoaded && catalogLoaded;
  const sells = useMemo(() => quotableProducts(catalog, overrides), [catalog, overrides]);

  // Auto-save: everything typed is kept in this browser, so leaving the page
  // by mistake never means starting again. Dropped once the quotation is saved.
  const draftData = useMemo<QuotationDraft>(() => {
    return {
      domain, avProjectType, aiProduct, costInputs, details: { ...details, quotationNumber: undefined }, cartItems, discounts, customProducts, activeResult, roomSeats,
      projectId, revisingFrom, revisionReason, wizardStep, quotationMode, proposalValue, estimators: estimatorValues
    };
  }, [
    domain, avProjectType, aiProduct, costInputs, details, cartItems, discounts, customProducts, activeResult, roomSeats,
    projectId, revisingFrom, revisionReason, wizardStep, quotationMode, proposalValue, estimatorValues
  ]);
  // Only once the user has changed something — opening the page, or a revision
  // loading its original, is not work worth a draft. Prepared By is left out
  // because it fills itself in from the project.
  const contentPrint = useMemo(
    () => JSON.stringify(draftData, (key, value) => (/^(preparedBy|wizardStep$|activeResult$|estimators$)/.test(key) ? undefined : value)),
    [draftData]
  );
  // null = take the current content as the new starting point.
  const [startPrint, setStartPrint] = useState<string | null>(contentPrint);
  const [touched, setTouched] = useState(!!restored);
  if (startPrint === null) setStartPrint(contentPrint);
  else if (!touched && contentPrint !== startPrint) setTouched(true);
  const autosave = useDraftAutosave(autosaveKey, draftData, touched && !savedQuotation, QUOTATION_DRAFT_DAYS);
  const [draftNotice, setDraftNotice] = useState(!!restored);

  async function handleStartFresh() {
    const ok = await confirm({
      title: 'Clear this draft and start fresh?',
      message: 'Everything filled in here will be removed. It has not been saved as a quotation, so it cannot be brought back.',
      confirmLabel: 'Clear and start fresh'
    });
    if (!ok) return;
    autosave.discard();
    onStartFresh();
  }

  function goNext() {
    if (wizardStep === 0 && quotationMode === 'proposal' && !proposalValue.kind) {
      setStepError('Choose whether this is a Project Proposal or a Tender Proposal before continuing.');
      return;
    }
    if (wizardStep === 0 && quotationMode !== 'proposal' && cartItems.length === 0 && customProducts.length === 0) {
      setStepError('Add at least one product (standard or custom) to the quote before continuing.');
      return;
    }
    // Revisions of older quotations that were saved without a project are
    // still allowed through; every NEW quotation must be linked (the create
    // API enforces the same rule).
    if (wizardStep === 0 && !revisingFrom && !projectId) {
      setStepError('Choose the project this quotation is for. If the client has no project yet, use “+ Add New Project”.');
      return;
    }
    if (wizardStep === 1 && !details.clientName.trim() && !details.clientCompany.trim()) {
      setStepError("Enter the client's name or company before continuing.");
      return;
    }
    setStepError('');
    // Already applied; opening this step again must not re-apply them over later changes.
    setInteractivePanelPreset(null);
    setConferencePreset(null);
    setCablesPreset(null);
    setLedPreset(null);
    setWizardStep((s) => Math.min(WIZARD_STEPS.length - 1, s + 1));
  }

  function goBack() {
    setStepError('');
    setWizardStep((s) => Math.max(0, s - 1));
  }

  useEffect(() => {
    // A draft of this revision already holds the original's content, plus the changes made to it.
    if (!reviseId || restored?.revisingFrom) return;
    fetch(`/api/quotations/${reviseId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((source: QuotationRecord | null) => {
        // Say so. This used to return silently, which left the reviser
        // looking at a blank new quotation with no hint that the source
        // failed to load — indistinguishable from the Revise button simply
        // not working.
        if (!source || !source.quotation_number) {
          toast.error('Could not load that quotation to revise. It may have been deleted, or you may not have access to it.');
          return;
        }
        setRevisingFrom({ id: reviseId, quotationNumber: source.quotation_number });
        setProjectId(source.project_id || '');
        setDetails((d) => ({
          ...d,
          preparedBy: source.prepared_by || d.preparedBy,
          preparedByPhone: source.prepared_by_phone || d.preparedByPhone,
          preparedByEmail: source.prepared_by_email || d.preparedByEmail,
          // '' (a legacy quotation with no linked prepared-by user) falls
          // back to the CURRENT reviser's own id, matching what the API
          // treats as "no change" — see the revise route's isChangingPreparedBy.
          preparedByUserId: source.prepared_by_user_id || d.preparedByUserId,
          clientName: source.client_name || '',
          clientCompany: source.client_company || '',
          clientEmail: source.client_email || '',
          clientPhone: source.client_phone || '',
          clientAddress: source.client_address || '',
          projectVertical: source.project_vertical || '',
          validityDays: source.validity_days || d.validityDays,
          freightIncluded: source.freight_included ?? d.freightIncluded,
          installationIncluded: source.installation_included ?? d.installationIncluded,
          deliveryPeriod: source.delivery_period || d.deliveryPeriod,
          warrantyTerms: source.warranty_terms || d.warrantyTerms,
          terms: normalizeTermsChoice(source.terms)
        }));

        // Carry the last quote's actual line items over as editable Custom
        // Products — the per-domain estimator wizards can't be "un-run" back
        // to their original inputs from a saved quote's flattened totals,
        // but every line item, quantity, and price the client already saw is
        // right here to tweak, remove, or add to, instead of the reviser
        // rebuilding the whole quote product-by-product from scratch.
        try {
          // The shape buildQuotationPayload() actually sends/saves as
          // products_json — grouped label + flattened LineItem[], not the
          // ProductGroup (start/end index) shape composition.productGroups
          // uses in memory.
          const groups: { label: string; lineItems: LineItem[]; remark?: string }[] = JSON.parse(source.products_json || '[]');
          // Negative, sequential ids — never collide with nextId.current's
          // own positive counter (used by every "+ Add" action elsewhere),
          // and mutating that shared ref from inside an effect is its own
          // hazard, so this avoids touching it at all.
          let seedId = -1;
          const items: CustomProduct[] = groups.flatMap((g) =>
            (g.lineItems || []).map((li) => ({
              id: seedId--,
              name: li.description || g.label,
              description: g.label,
              unit: li.unit || '',
              qty: Number(li.qty) || 1,
              price: Number(li.rate) || 0,
              remarks: g.remark || '',
              ...(li.imageUrl ? { imageUrl: li.imageUrl } : {})
            }))
          );
          if (items.length) {
            setCustomProducts(items);
            setQuotationMode('custom');
          }
        } catch {
          // Malformed/legacy products_json — leave the cart empty rather
          // than block the revision.
        }
        setCostInputs((c) => ({ ...c, markupPercent: source.markup_percent || 0 }));
        if (source.discount_total) {
          setDiscounts([{ id: -1_000_000, label: `Carried over from ${source.quotation_number}`, type: 'flat', value: source.discount_total }]);
        }
        setStartPrint(null);
      })
      .catch(() => toast.error('Could not reach the server to load that quotation.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviseId]);

  useEffect(() => {
    fetch('/api/config/public')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PublicAppConfig | null) => setPublicConfig(data))
      .catch(() => setPublicConfig(null));
  }, []);

  useEffect(() => {
    // Someone allowed to prepare a quotation FOR another sales person needs
    // that person's projects in the picker too, or the Prepared By choice has
    // nothing to attach to. The route ignores the param for everyone else.
    fetchCached(canActOnBehalf(currentUser.username) ? '/api/projects?scope=on-behalf' : '/api/projects', OPTIONS_TTL_MS)
      .then((data: ProjectRecord[]) => setProjects(data))
      .catch(() => setProjects([]));
  }, [currentUser.username]);

  useEffect(() => {
    fetchCached('/api/products')
      .then((data: { id: string; name: string }[]) => setProductCatalog(data.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => setProductCatalog([]));
  }, []);

  useEffect(() => {
    fetch('/api/product-overrides')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: CatalogOverrideRow[]) => setOverrides(buildOverrideMap(rows)))
      .catch(() => setOverrides(new Map()))
      .finally(() => setOverridesLoaded(true));
  }, []);

  const [onBehalfOptions, setOnBehalfOptions] = useState<TeamMemberOption[] | null>(null);
  useEffect(() => {
    if (!canActOnBehalf(currentUser.username)) return;
    fetch('/api/quotations/on-behalf-options')
      .then((r) => (r.ok ? r.json() : []))
      .then((data: TeamMemberOption[]) => setOnBehalfOptions(data))
      .catch(() => setOnBehalfOptions([]));
  }, [currentUser.username]);

  // Technical staff quoting on a project owned by a sales person: Prepared By
  // defaults to that owner, so the quotation is issued in their name and
  // lands in their Existing Quotations, with a two-option picker (self +
  // owner) to switch back. The allowlist path above takes precedence, and a
  // revision keeps the prepared-by it inherited from its source quotation.
  // Driven from the project picker's onChange (handleProjectOnBehalfChange)
  // rather than an effect on projectId, so clearing the project resets
  // Prepared By in the same event instead of a cascading effect render.
  const isTechnical = isTechnicalRole(currentUser.role);
  const usesProjectOnBehalf = isTechnical && !canActOnBehalf(currentUser.username) && !reviseId;
  const [projectOnBehalfOptions, setProjectOnBehalfOptions] = useState<TeamMemberOption[] | null>(null);
  const projectOnBehalfRequest = useRef(0);

  function applyProjectOnBehalf(options: TeamMemberOption[] | null, keepPreparedBy = false) {
    const owner = options?.length === 2 ? options.find((o) => o.id !== currentUser.id) : undefined;
    setProjectOnBehalfOptions(owner ? options : null);
    if (keepPreparedBy) return;
    setDetails((d) => {
      if (owner) return { ...d, ...preparedByFields(owner) };
      return d.preparedByUserId === currentUser.id ? d : { ...d, ...preparedByFields(currentUser) };
    });
  }

  function loadProjectOnBehalf(nextProjectId: string, keepPreparedBy = false) {
    // Only the latest selection's response counts — switching projects
    // quickly mustn't let an earlier, slower answer default the wrong owner.
    const request = ++projectOnBehalfRequest.current;
    fetch(`/api/quotations/on-behalf-options?projectId=${encodeURIComponent(nextProjectId)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data: TeamMemberOption[]) => {
        if (request === projectOnBehalfRequest.current) applyProjectOnBehalf(Array.isArray(data) ? data : null, keepPreparedBy);
      })
      .catch(() => {
        if (request === projectOnBehalfRequest.current) applyProjectOnBehalf(null, keepPreparedBy);
      });
  }

  function handleProjectOnBehalfChange(nextProjectId: string) {
    if (!usesProjectOnBehalf) return;
    if (nextProjectId) {
      loadProjectOnBehalf(nextProjectId);
      return;
    }
    projectOnBehalfRequest.current++; // drop any answer still in flight
    applyProjectOnBehalf(null);
  }

  // A ?projectId= deep link arrives already selected, with no onChange. So does
  // a draft, whose Prepared By was already chosen.
  useEffect(() => {
    if (usesProjectOnBehalf && projectId) loadProjectOnBehalf(projectId, !!restored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedProject = useMemo(() => projects.find((p) => p.id === projectId) || null, [projects, projectId]);

  function selectProject(next: string, project?: ProjectRecord | null) {
    setProjectId(next);
    if (project) {
      // A project just made via "+ Add New Project" isn't in
      // this list yet — upsert it so selectedProject resolves.
      setProjects((prev) => (prev.some((p) => p.id === project.id) ? prev.map((p) => (p.id === project.id ? project : p)) : [project, ...prev]));
      setDetails((d) => ({
        ...d,
        clientName: project.client_name || d.clientName,
        clientCompany: project.company || d.clientCompany,
        clientEmail: project.email || d.clientEmail,
        clientPhone: project.phone || d.clientPhone,
        clientAddress: project.address || d.clientAddress
      }));
    }
    handleProjectOnBehalfChange(next);
  }

  // "This client already has a project" — when the client company typed on
  // the Client Details step matches other existing projects than the one
  // picked (or none is picked), offer them, so a quote isn't attached to the
  // wrong deal or a duplicate one (e.g. an on-behalf quote missing the rep's
  // own project).
  const matchingClientProjects = useMemo(() => {
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const company = norm(details.clientCompany || '');
    if (company.length < 3) return [];
    return projects.filter((p) => p.id !== projectId && norm(p.company || '') === company).slice(0, 3);
  }, [projects, projectId, details.clientCompany]);

  const nextId = useRef(nextRowId(cartItems, discounts, customProducts));
  const presetNonce = useRef(1);
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const roomSuggestions = useMemo(() => getRoomSuggestions(roomSeats), [roomSeats]);

  function applyRoomSuggestion(item: (typeof roomSuggestions.items)[number]) {
    setAvProjectType(item.avProjectType);
    const nonce = presetNonce.current++;
    if (item.avProjectType === 'interactive-panel') setInteractivePanelPreset({ nonce, modelKey: item.modelKey });
    else if (item.avProjectType === 'conference') setConferencePreset({ nonce, modelKey: item.modelKey });
    else if (item.avProjectType === 'cables') setCablesPreset({ nonce, modelKey: item.modelKey });
    else if (item.avProjectType === 'led' && item.ledDimensions) {
      setLedPreset({ nonce, modelKey: item.modelKey, heightFt: item.ledDimensions.heightFt, widthFt: item.ledDimensions.widthFt });
    }
  }

  const activeDomains = useMemo(() => {
    const domains = new Set(cartItems.map((i) => i.domainKey));
    if (activeResult) domains.add(activeResult.domainKey);
    else if (domain) domains.add(domain);
    return [...domains];
  }, [cartItems, activeResult, domain]);

  function patchQuotationNumberForDomains(domains: DomainKey[]) {
    const prefix = computeQuotationPrefix(domains);
    setDetails((d) => ({ ...d, quotationNumber: refreshDraftQuotationNumber(d.quotationNumber, companyPrefix, prefix) }));
  }

  // The draft number needs the organization's own prefix, so it is filled in
  // once the settings arrive. A number the server already assigned stays.
  useEffect(() => {
    if (!companyPrefix) return;
    setDetails((d) =>
      !d.quotationNumber.trim() || isDraftQuotationNumber(d.quotationNumber)
        ? { ...d, quotationNumber: refreshDraftQuotationNumber(d.quotationNumber, companyPrefix, computeQuotationPrefix(activeDomains)) }
        : d
    );
    // Domain changes go through patchQuotationNumberForDomains.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyPrefix]);

  function handleDomainChange(next: DomainKey | '') {
    setDomain(next);
    setAvProjectType('');
    setAiProduct(next === 'visitiq' ? 'visitiq' : '');
    setActiveResult(null);
    const domains = new Set(cartItems.map((i) => i.domainKey));
    if (next) domains.add(next);
    patchQuotationNumberForDomains([...domains]);
  }

  const composition = useMemo(
    () => composeQuote({ activeResult, cartItems, customProducts, discounts, markupPercent: costInputs.markupPercent, catalog: productCatalog }),
    [activeResult, cartItems, customProducts, discounts, costInputs.markupPercent, productCatalog]
  );

  const hasActivePriced = !!activeResult && activeResult.lineItems.length > 0;
  // Section numbers continue after the category / AV product pickers.
  const pricingStep = domain === 'av' || domain === 'ai' || domain === 'visitiq' ? 5 : 4;
  const cartTotal = cartItems.reduce((sum, item) => sum + item.subtotal, 0);
  const customProductsTotal = customProducts.reduce((sum, item) => sum + Math.max(1, Math.round(item.qty) || 1) * (Number(item.price) || 0), 0);

  function handleAddToQuote() {
    if (!activeResult || !activeResult.lineItems.length) {
      toast.error('Pick a product and configure it above before adding it to the quote.');
      return;
    }
    const newItem: CartItem = { ...activeResult, id: nextId.current++ };
    setCartItems((prev) => [...prev, newItem]);
    const domains = new Set(cartItems.map((i) => i.domainKey));
    domains.add(activeResult.domainKey);
    patchQuotationNumberForDomains([...domains]);

    // Force an explicit choice for the next product — leaving the just-added
    // configuration on screen reads as "still pending" to sales reps and
    // risks it being duplicated or mistaken for not-yet-added.
    setDomain(''); setAiProduct('');
    setAvProjectType('');
    setActiveResult(null);
    setInteractivePanelPreset(null);
    setConferencePreset(null);
    setCablesPreset(null);
    setLedPreset(null);
    setEstimatorValues({});
    setResetKey((k) => k + 1);
  }

  function buildQuotationPayload() {
    // A Proposal carries no line items — the commercial terms and its own
    // uploaded document (attachmentUrls, already stored via the form) ARE the
    // quotation. There is therefore nothing to total up, so quoteValue (asked
    // for on BOTH kinds, and required before save — see handleDownloadPdf) is
    // the logged total, and a proposal reports alongside priced quotations on
    // the strength of that one typed figure.
    if (quotationMode === 'proposal') {
      const quoteValue = Number(proposalValue.quoteValue);
      return {
        domains: [] as DomainKey[],
        projectId,
        preparedBy: details.preparedBy,
        preparedByPhone: details.preparedByPhone,
        preparedByEmail: details.preparedByEmail,
        preparedByUserId: details.preparedByUserId,
        clientName: details.clientName,
        clientCompany: details.clientCompany,
        clientEmail: details.clientEmail,
        clientPhone: details.clientPhone,
        clientAddress: details.clientAddress,
        projectVertical: details.projectVertical,
        domainSummary: '',
        productsSummary: proposalValue.kind === 'tender' ? `Tender Proposal — ${proposalValue.tenderRefNumber || 'no ref number'}` : 'Project Proposal',
        products: [],
        subtotal: 0,
        markupPercent: 0,
        discountTotal: 0,
        gstAmount: 0,
        total: Number.isFinite(quoteValue) ? quoteValue : 0,
        validityDays: details.validityDays,
        freightIncluded: details.freightIncluded,
        installationIncluded: details.installationIncluded,
        deliveryPeriod: details.deliveryPeriod,
        warrantyTerms: details.warrantyTerms,
        terms: details.terms,
        proposalKind: proposalValue.kind || null,
        proposal: proposalValue
      };
    }
    const products = composition.productGroups
      .filter((g) => g.end > g.start)
      .map((g) => ({ label: g.label, lineItems: composition.lineItems.slice(g.start, g.end), remark: g.remark }));
    const domainSummary = activeDomains.map((d) => DOMAIN_DISPLAY_NAME[d] || d).join(', ');
    return {
      domains: activeDomains,
      projectId,
      preparedBy: details.preparedBy,
      preparedByPhone: details.preparedByPhone,
      preparedByEmail: details.preparedByEmail,
      preparedByUserId: details.preparedByUserId,
      clientName: details.clientName,
      clientCompany: details.clientCompany,
      clientEmail: details.clientEmail,
      clientPhone: details.clientPhone,
      clientAddress: details.clientAddress,
      projectVertical: details.projectVertical,
      domainSummary,
      productsSummary: products.map((p) => p.label).join('; '),
      products,
      subtotal: composition.totals.subtotal,
      markupPercent: composition.totals.markup,
      discountTotal: composition.totals.discountTotal,
      gstAmount: composition.totals.gstAmount,
      total: composition.totals.total,
      validityDays: details.validityDays,
      freightIncluded: details.freightIncluded,
      installationIncluded: details.installationIncluded,
      deliveryPeriod: details.deliveryPeriod,
      warrantyTerms: details.warrantyTerms,
      terms: details.terms
    };
  }

  // Backs QuotationProposalForm's onFillProject: a detail typed into the
  // proposal that the linked project doesn't have yet gets written back to
  // it, same-origin fields only (see lib/projectIntake.ts) — silently a
  // no-op with no project selected. PATCH /api/projects/[id] itself only
  // ever fills a blank field (never overwrites one already set), matching
  // the form's own guard — this is belt and suspenders, not the only check.
  async function handleFillProject(patch: Record<string, string | number>) {
    if (!projectId) return;
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (!response.ok) return;
      invalidateProjectCaches();
      const updated = await response.json();
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch {
      // Best-effort — the proposal itself already has the value either way,
      // this only saves it from having to be typed again on the project.
    }
  }

  async function saveQuotationToServer(): Promise<{ id: string; quotation_number: string } | null> {
    // Already logged — hand back the record that exists instead of creating a
    // second one.
    //
    // The button is disabled while a save runs (pdfBusy), so a fast
    // double-click was never the problem. What happened is slower and easier
    // to do: the first press finishes, pdfBusy clears, the button re-enables,
    // the PDF download is not obvious, so the quotation is pressed again —
    // and a second POST mints a second number. That produced
    // NT-GEN-24/10/2026/003 and /004, same client and same total, seven
    // seconds apart. Pressing again now simply re-downloads the PDF for the
    // quotation already saved, which is what the person wanted both times.
    //
    // Guards a revision too: pressing twice there created revision 2 of the
    // same original, which is the identical bug one level along.
    if (savedQuotation) return savedQuotation;

    const isRevision = !!revisingFrom;
    const url = isRevision ? `/api/quotations/${revisingFrom!.id}/revise` : '/api/quotations';
    const payload = isRevision ? { ...buildQuotationPayload(), reason: revisionReason } : buildQuotationPayload();
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || `Server responded with ${response.status}`);
      }
      const record = await response.json();
      setDetails((d) => ({ ...d, quotationNumber: record.quotation_number }));
      setLogStatus({
        text: isRevision ? `Saved as revision ${record.quotation_number} (original ${revisingFrom!.quotationNumber} unchanged).` : `Saved to quotation log as ${record.quotation_number}.`,
        tone: 'success'
      });
      setSavedQuotation({ id: record.id, quotation_number: record.quotation_number });
      autosave.discard();
      setDraftNotice(false);
      return record;
    } catch (error) {
      setLogStatus({
        text: error instanceof Error && isRevision ? error.message : 'Quotation record server not reachable — PDF generated locally but NOT logged.',
        tone: 'error'
      });
      return null;
    }
  }

  async function handleMoveToDemo() {
    if (!savedQuotation) return;
    setMovingToDemo(true);
    try {
      const response = await fetch(`/api/quotations/${savedQuotation.id}/move-to-demo`, { method: 'POST' });
      if (!response.ok) throw new Error(String(response.status));
      const json = await response.json();
      setProjects((prev) => prev.map((p) => (p.id === json.project?.id ? json.project : p)));
      router.push(`/demo-schedule?projectId=${projectId}`);
    } catch {
      toast.error('Could not move this project to the Demo stage. Please try again.');
    } finally {
      setMovingToDemo(false);
    }
  }

  async function handleDownloadPdf() {
    if (revisingFrom && !revisionReason.trim()) {
      toast.error('Enter a reason for this revision before saving.');
      return;
    }
    // A Proposal's price cannot be computed — there are no line items, only
    // the uploaded document — so it has to be typed in. Without this guard the
    // quotation saved at ₹0 and then reported as a ₹0 deal, which is the bug
    // this check exists to stop rather than a style preference. The API stays
    // permissive so proposals created before this field existed still load.
    if (quotationMode === 'proposal') {
      const typed = proposalValue.quoteValue.trim();
      if (!typed) {
        toast.error('Enter the value of this proposal before saving — otherwise it is logged as ₹0.');
        return;
      }
      if (!Number.isFinite(Number(typed)) || Number(typed) <= 0) {
        toast.error('The proposal value must be a number greater than zero, with no commas or ₹ sign.');
        return;
      }
    }
    setPdfBusy(true);
    try {
      const record = await saveQuotationToServer();
      // A Proposal has no line items to lay out a PDF from — its own
      // commercial document was already uploaded through the form
      // (proposalValue.attachmentUrls) and IS the deliverable. Logging it is
      // the whole job here.
      if (quotationMode === 'proposal') return;
      const quotationNumber = record?.quotation_number || details.quotationNumber || generateDraftQuotationNumber(seriesPrefix(publicConfig, 'quotation'), computeQuotationPrefix(activeDomains));
      await generateQuotationPdf({
        quotationNumber,
        preparedBy: details.preparedBy,
        preparedByPhone: details.preparedByPhone,
        preparedByEmail: details.preparedByEmail,
        clientCompany: details.clientCompany,
        clientName: details.clientName,
        clientEmail: details.clientEmail,
        clientPhone: details.clientPhone,
        clientAddress: details.clientAddress,
        projectVertical: details.projectVertical,
        validityDays: details.validityDays,
        freightIncluded: details.freightIncluded,
        installationIncluded: details.installationIncluded,
        deliveryPeriod: details.deliveryPeriod,
        warrantyTerms: details.warrantyTerms,
        terms: details.terms,
        lineItems: composition.lineItems,
        productGroups: composition.productGroups,
        totals: composition.totals,
        companyOverride: publicConfig
          ? { legalName: publicConfig.companyLegalName, addressLines: [publicConfig.addressLine1, publicConfig.addressLine2, publicConfig.addressLine3].filter(Boolean), contactEmail: publicConfig.contactEmail }
          : undefined,
        termsOverride: publicConfig?.quotationTerms,
        branding
      });
    } catch (error) {
      toast.error('PDF library failed to load or generate. Check your internet connection and try again.');
      // eslint-disable-next-line no-console
      console.error(error);
    } finally {
      setPdfBusy(false);
    }
  }

  function handleReset() {
    setDomain(''); setAiProduct('');
    setAvProjectType('');
    setCostInputs(DEFAULT_COST_INPUTS);
    // The project stays selected across Start Over, so keep its sales-person
    // default too (see applyProjectOnBehalf).
    // A revision keeps the prepared-by it inherited — starting the products
    // over must not quietly reissue the quotation in the reviser's own name.
    const projectOwner = projectOnBehalfOptions?.find((o) => o.id !== currentUser.id);
    const keptPreparedBy = revisingFrom
      ? { preparedBy: details.preparedBy, preparedByPhone: details.preparedByPhone, preparedByEmail: details.preparedByEmail, preparedByUserId: details.preparedByUserId }
      : projectOwner ? preparedByFields(projectOwner) : {};
    setDetails({ ...defaultDetails(currentUser, companyPrefix), ...keptPreparedBy });
    setCartItems([]);
    setDiscounts([]);
    setCustomProducts([]);
    setActiveResult(null);
    setLogStatus(null);
    setResetKey((k) => k + 1);
    setRoomSeats(10);
    setInteractivePanelPreset(null);
    setConferencePreset(null);
    setCablesPreset(null);
    setLedPreset(null);
    setSavedQuotation(null);
    setWizardStep(0);
    setStepError('');
    setEstimatorValues({});
    autosave.discard();
    setDraftNotice(false);
    setTouched(false);
    setStartPrint(null);
  }


  const isAv = domain === 'av';
  const isAiGroup = domain === 'ai' || domain === 'visitiq';
  const aiSelected: AiProduct | '' = domain === 'visitiq' ? 'visitiq' : aiProduct;
  function pickAiProduct(p: AiProduct) {
    if (p === 'visitiq') {
      if (domain !== 'visitiq') handleDomainChange('visitiq');
    } else {
      if (domain !== 'ai') handleDomainChange('ai');
      setActiveResult(null);
    }
    setAiProduct(p);
  }
  const showScaffolding = isAv && (avProjectType === 'standee' || avProjectType === 'led');

  const MODE_OPTIONS: ChoiceOption<'standard' | 'custom' | 'proposal'>[] = [
    { value: 'standard', label: 'Standard products', hint: 'From our catalogue', icon: Package },
    { value: 'custom', label: 'Custom items', hint: 'Type your own items & prices', icon: SquarePen },
    { value: 'proposal', label: 'Tender proposal', hint: 'Bid terms + attach document', icon: FileSignature }
  ];
  // Only what this organization has products for (lib/catalogBase.ts).
  const DOMAIN_OPTIONS = ([
    { value: 'av', label: 'AV', hint: 'Displays, LED, panels, cameras, cables', icon: Tv, show: sells.av },
    { value: 'robotics', label: 'Robotics', hint: 'Service & delivery robots', icon: Bot, show: sells.robotics },
    { value: 'ai', label: 'AI', hint: sells.aiServices ? 'NTRA, VisitIQ, MatrixIQ, MeetIQ, NTalk' : 'AI analytics & visitor management', icon: Sparkles, show: sells.ai },
    { value: 'si', label: 'System Integration', hint: 'Integration projects', icon: Layers, show: true }
  ] as (ChoiceOption<DomainKey> & { show: boolean })[]).filter((o) => o.show);
  const AI_PRODUCT_OPTIONS = ([
    { value: 'ntra', label: 'NTRA', hint: 'AI video analytics', icon: Sparkles, show: sells.ntra },
    { value: 'visitiq', label: 'VisitIQ', hint: 'Visitor management (VMS)', icon: ScanFace, show: sells.visitiq },
    { value: 'matrixiq', label: 'MatrixIQ', hint: 'Business platform — by module', icon: LayoutDashboard, show: sells.aiServices },
    { value: 'meetiq', label: 'MeetIQ', hint: '₹3/min · min 5,000 min', icon: Video, show: sells.aiServices },
    { value: 'ntalk', label: 'NTalk', hint: 'Callbot · ₹7/min', icon: PhoneCall, show: sells.aiServices }
  ] as (ChoiceOption<AiProduct> & { show: boolean })[]).filter((o) => o.show);
  const AV_TYPE_OPTIONS = ([
    { value: 'av-solution', label: 'AV Solution', hint: 'Suggest by room size', icon: Building2, show: sells.avSolution },
    { value: 'standee', label: 'Standee', icon: PanelTop, show: sells.standee },
    { value: 'led', label: 'Active LED', icon: Monitor, show: sells.led },
    { value: 'interactive-panel', label: 'Interactive Flat Panel', icon: Presentation, show: sells.interactivePanel },
    { value: 'conference', label: 'Cameras & Microphones', hint: 'Conferencing', icon: Camera, show: sells.conference },
    { value: 'cables', label: 'AV Cables', icon: Cable, show: sells.cables }
  ] as (ChoiceOption<AvProjectType> & { show: boolean })[]).filter((o) => o.show);

  const content = (
    <div className={pro.root}>
        {/* Inside the Quotations page the role tag and Quotation History
            button live on its tab row (components/QuotationsView.tsx). */}
        {!embedded && (
          <div className={styles.topBar}>
            <span className={`${styles.rolePill} ${ROLE_PILL_CLASS[currentUser.role] || styles.rolePillUser}`}>{ROLE_LABELS[currentUser.role] || currentUser.role}</span>
            {isPrivileged && (
              <CommonButton href="/quotation-history" leadingIcon={<History />} className={styles.topBarRight}>
                Quotation History
              </CommonButton>
            )}
          </div>
        )}
        {draft && draftNotice && (
          <DraftNotice
            actions={
              <>
                <CommonButton size="sm" variant="secondary" onClick={handleStartFresh}>Start fresh</CommonButton>
                <CommonButton size="sm" variant="ghost" onClick={() => setDraftNotice(false)}>OK</CommonButton>
              </>
            }
          >
            Your unfinished quotation is back, as you left it at {formatDraftTime(draft.at)}. Prices are from when each item was added.
          </DraftNotice>
        )}
        {revisingFrom && (
          <div className={`${styles.sectionPanel} ${pro.panel} ${styles.revisionBanner}`}>
            <div className={styles.revisionBannerTitle}>
              Revising {revisingFrom.quotationNumber} — the original stays unchanged. Reconfigure the products below, then save to create a new version.
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="revisionReason">Reason for this revision (required)</label>
              <input
                id="revisionReason"
                className={styles.formControl}
                placeholder="e.g. Client requested a lower quantity, price renegotiated…"
                value={revisionReason}
                onChange={(e) => setRevisionReason(e.target.value)}
                required
              />
            </div>
          </div>
        )}

        <div className={`${historyStyles.wizardSteps} ${pro.steps}`}>
          {WIZARD_STEPS.map((s, i) => (
            <button
              key={s.label}
              type="button"
              className={`${historyStyles.wizardStep} ${pro.step} ${i === wizardStep ? historyStyles.wizardStepActive : ''} ${i < wizardStep ? historyStyles.wizardStepDone : ''}`}
              onClick={() => i < wizardStep && setWizardStep(i)}
            >
              <span className={`${historyStyles.wizardStepCircle} ${pro.stepCircle}`}>{i < wizardStep ? <Check size={16} strokeWidth={2.5} aria-label="Completed" /> : s.icon}</span>
              <span className={`${historyStyles.wizardStepLabel} ${pro.stepLabel}`}>{i + 1}. {s.label}</span>
            </button>
          ))}
        </div>

        {stepError && <div className={historyStyles.loginError}>{stepError}</div>}

        {wizardStep === 0 && (
          <div className={`${historyStyles.wizardCard} ${pro.card}`}>
            <h2 className={`${historyStyles.wizardCardTitle} ${pro.cardTitle}`}><Package size={22} /> Build the Quote</h2>
            <div className={`${historyStyles.wizardCardHint} ${pro.cardHint}`}>
              {quotationMode === 'proposal'
                ? 'Record the commercial terms of a bid and attach the prepared document — no priced line items needed.'
                : quotationMode === 'custom'
                ? 'Add one or more custom line items below — no catalog product is required. You can still add standard products too, if this quote is a mix of both.'
                : 'Select a product category, configure the product, then add it to the quotation. Repeat for each additional product.'}
            </div>

            {/* Running summary — users always see what is already in the
                quotation and the current value, without scrolling down. */}
            {quotationMode !== 'proposal' && (
              <div className={pro.summary} role="status" aria-live="polite">
                <div className={pro.summaryItem}>
                  <span className={pro.summaryLabel}>Products added</span>
                  <strong>{cartItems.length}</strong>
                </div>
                <div className={pro.summaryItem}>
                  <span className={pro.summaryLabel}>Additional items</span>
                  <strong>{customProducts.length}</strong>
                </div>
                <div className={pro.summaryItem}>
                  <span className={pro.summaryLabel}>Discounts</span>
                  <strong>{discounts.length}</strong>
                </div>
                <div className={`${pro.summaryItem} ${pro.summaryTotal}`}>
                  <span className={pro.summaryLabel}>Estimated total (incl. GST)</span>
                  <strong>₹{Math.round(composition.totals.total).toLocaleString('en-IN')}</strong>
                </div>
                {activeResult && activeResult.lineItems.length > 0 && (
                  <span className={pro.summaryNote}>Includes the product being configured — add it to the quotation to keep it.</span>
                )}
              </div>
            )}

            <ChoiceCards
              step={1}
              title="What kind of quotation?"
              subtitle="Not sure? Choose Standard products."
              options={MODE_OPTIONS}
              value={quotationMode}
              onChange={(m) => setQuotationMode(m)}
            />

            {/* Shared by every mode: which project (if any) this quotation is
                for. A Proposal reads its project via ProjectSelect too — the
                form pre-fills from it and writes missing details back. */}
            <div className={`${styles.sectionPanel} ${pro.panel}`}>
              <StepLabel step={2} done={!!projectId} title="Which project is this for?" subtitle="Every quotation must belong to a project. Search for the client's project, or use “+ Add New Project” if this client has none yet." />
              <div className={`${styles.row} ${styles.columns}`}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="projectSelect">Project</label>
                  <ProjectSelect
                    id="projectSelect"
                    value={projectId}
                    placeholder="-- Choose the project --"
                    onChange={selectProject}
                  />
                  {selectedProject && <div className={styles.small}>Stage: {PROJECT_STAGE_LABEL[selectedProject.stage]}</div>}
                </div>
              </div>
            </div>

            {quotationMode === 'proposal' ? (
              <QuotationProposalForm
                project={selectedProject}
                value={proposalValue}
                onChange={setProposalValue}
                onFillProject={handleFillProject}
              />
            ) : (
              <>
              <div className={`${styles.sectionPanel} ${pro.panel}`}>
              {quotationMode === 'custom' ? (
                <details>
                  <summary className={styles.summaryToggle}>
                    + Also add Standard Product Quotation items (optional)
                  </summary>
                  <div className={`${styles.row} ${styles.columns} ${styles.rowSpacedTop}`}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="domainSelect">What are you quoting?</label>
                      <Select id="domainSelect" value={domain} onChange={(e) => handleDomainChange(e.target.value as DomainKey | '')}>
                        <option value="">-- Choose a product category --</option>
                        <option value="av">AV</option>
                        <option value="robotics">Robotics</option>
                        <option value="ai">AI — NTRA, MatrixIQ, MeetIQ, NTalk</option>
                        <option value="si">System Integration</option>
                        <option value="visitiq">AI — VisitIQ VMS (Visitor Management System)</option>
                      </Select>
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="projectVertical">Client&apos;s industry (optional)</label>
                      <Select
                        id="projectVertical"
                        value={details.projectVertical}
                        onChange={(e) => setDetails((d) => ({ ...d, projectVertical: e.target.value }))}
                      >
                        <option value="">Not specified</option>
                        <option value="Corporate">Corporate</option>
                        <option value="Retail">Retail</option>
                        <option value="Education">Education</option>
                        <option value="Hospitality">Hospitality</option>
                        <option value="Healthcare">Healthcare</option>
                        <option value="Government">Government</option>
                        <option value="Other">Other</option>
                      </Select>
                    </div>
                  </div>
                </details>
              ) : (
                <>
                {catalogFailed && !catalogLoaded && (
                  <div className={`${styles.small} ${pro.hintLine}`} role="alert">
                    <Info size={16} aria-hidden="true" />
                    Could not load your product list.
                    <CommonButton variant="outlined" size="sm" onClick={reloadCatalog}>Try again</CommonButton>
                  </div>
                )}
                {estimatorsReady && !catalog.starter && !sells.av && !sells.robotics && !sells.ai && (
                  <div className={`${styles.small} ${pro.hintLine}`}>
                    <Info size={16} aria-hidden="true" />
                    To quote your own products, choose &ldquo;Custom items&rdquo; above. It lists everything in your Product Master.
                  </div>
                )}
                {estimatorsReady ? (
                  <ChoiceCards step={3} title="What are you quoting?" subtitle="Tap the product category." options={DOMAIN_OPTIONS} value={domain === 'visitiq' ? 'ai' : domain} onChange={(d) => { if (!(d === 'ai' && isAiGroup)) handleDomainChange(d); }} compact />
                ) : !catalogFailed && (
                  <div className={`${styles.small} ${pro.hintLine}`} role="status">Loading your products…</div>
                )}
                <div className={`${styles.row} ${styles.columns}`}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="projectVertical">Client&apos;s industry (optional)</label>
                    <Select
                      id="projectVertical"
                      value={details.projectVertical}
                      onChange={(e) => setDetails((d) => ({ ...d, projectVertical: e.target.value }))}
                    >
                      <option value="">Not specified</option>
                      <option value="Corporate">Corporate</option>
                      <option value="Retail">Retail</option>
                      <option value="Education">Education</option>
                      <option value="Hospitality">Hospitality</option>
                      <option value="Healthcare">Healthcare</option>
                      <option value="Government">Government</option>
                      <option value="Other">Other</option>
                    </Select>
                  </div>
                </div>
                </>
              )}
            </div>

            {isAv && (
              <ChoiceCards step={4} title="Which AV product?" subtitle="Tap one — its settings open just below." options={AV_TYPE_OPTIONS} value={avProjectType} onChange={(t) => setAvProjectType(t)} compact />
            )}

            {isAiGroup && (
              <ChoiceCards step={4} title="Which AI product?" subtitle="Tap one — its settings open just below." options={AI_PRODUCT_OPTIONS} value={aiSelected} onChange={(p) => pickAiProduct(p)} compact />
            )}

            {((!domain) || (isAv && !avProjectType) || (isAiGroup && !aiSelected)) && (
              <div className={`${styles.sectionPanel} ${pro.panel}`}>
                <div className={`${styles.small} ${pro.hintLine}`}>
                  <Info size={16} aria-hidden="true" />
                  {!domain
                    ? (cartItems.length ? 'To add another product, select its category above. Otherwise, continue to Client Details.' : 'Select a product category above to begin the quotation.')
                    : isAiGroup ? 'Select the AI product to be quoted.' : 'Select the AV product to be quoted.'}
                </div>
              </div>
            )}

            {isAv && avProjectType === 'av-solution' && (
              <div className={`${styles.sectionPanel} ${pro.panel}`}>
                <h2 className={styles.h2}>AV Solution</h2>
                <div className={`${styles.row} ${styles.columns}`}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="roomSeats">Room size (number of seats)</label>
                    <input
                      id="roomSeats"
                      className={styles.formControl}
                      type="number"
                      step={1}
                      min={1}
                      value={roomSeats}
                      onFocus={selectAllOnFocus}
                      onChange={(e) => setRoomSeats(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Suggested for</label>
                    <div className={`${styles.small} ${styles.smallTopPad}`}>{roomSuggestions.tierLabel}</div>
                  </div>
                </div>
                <div className={`${styles.small} ${styles.smallBottomSpace}`}>
                  Tailored suggestions across every AV product category for this room size — click one to switch the product type and apply it. (Standees are lobby/signage kiosks, so they're not sized by seat count.)
                </div>
                {roomSuggestions.items.map((item) => (
                  <div key={item.avProjectType} className={styles.lineItemRow}>
                    <span className={styles.flexFill}>
                      <strong>{item.categoryLabel}:</strong> {item.modelLabel} — {item.reason}
                    </span>
                    <CommonButton size="sm" onClick={() => applyRoomSuggestion(item)}>
                      Use this
                    </CommonButton>
                  </div>
                ))}
              </div>
            )}

            {estimatorsReady && (
            <ProductCatalogContext.Provider value={catalog}>
            <EstimatorMemoryContext.Provider value={estimatorMemory}>
            {sells.standee && <StandeeEstimator key={`standee-${resetKey}`} active={isAv && avProjectType === 'standee'} costInputs={costInputs} onResultChange={setActiveResult} overrides={overrides} />}
            {sells.led && <LedEstimator key={`led-${resetKey}`} active={isAv && avProjectType === 'led'} costInputs={costInputs} onResultChange={setActiveResult} presetModel={ledPreset} overrides={overrides} />}
            {sells.conference && <ConferenceEstimator key={`conference-${resetKey}`} active={isAv && avProjectType === 'conference'} costInputs={costInputs} onResultChange={setActiveResult} presetModel={conferencePreset} overrides={overrides} />}
            {sells.interactivePanel && <InteractivePanelEstimator key={`ifp-${resetKey}`} active={isAv && avProjectType === 'interactive-panel'} costInputs={costInputs} onResultChange={setActiveResult} presetModel={interactivePanelPreset} overrides={overrides} />}
            {sells.cables && <CablesEstimator key={`cables-${resetKey}`} active={isAv && avProjectType === 'cables'} costInputs={costInputs} onResultChange={setActiveResult} presetModel={cablesPreset} overrides={overrides} />}
            {sells.robotics && <RoboticsEstimator key={`robotics-${resetKey}`} active={domain === 'robotics'} onResultChange={setActiveResult} overrides={overrides} />}
            {sells.ntra && <AiAnalyticsEstimator key={`ai-${resetKey}`} active={domain === 'ai' && aiProduct === 'ntra'} onResultChange={setActiveResult} canEditPricing={canEditPricing} overrides={overrides} />}
            <SiEstimator key={`si-${resetKey}`} active={domain === 'si'} onResultChange={setActiveResult} />
            {sells.visitiq && <VisitIqEstimator key={`visitiq-${resetKey}`} active={domain === 'visitiq'} onResultChange={setActiveResult} overrides={overrides} />}
            <MatrixIqEstimator key={`matrixiq-${resetKey}`} active={domain === 'ai' && aiProduct === 'matrixiq'} onResultChange={setActiveResult} />
            <MeetIqEstimator key={`meetiq-${resetKey}`} active={domain === 'ai' && aiProduct === 'meetiq'} onResultChange={setActiveResult} />
            <NtalkEstimator key={`ntalk-${resetKey}`} active={domain === 'ai' && aiProduct === 'ntalk'} onResultChange={setActiveResult} />
            </EstimatorMemoryContext.Provider>
            </ProductCatalogContext.Provider>
            )}

            {/* The product is configured: the one action that matters now sits
                right under it, with what is being added and its value. */}
            {hasActivePriced && activeResult && (
              <div className={pro.readyBar} role="region" aria-label="Product ready to add">
                <span className={pro.readyIcon}><Check size={20} strokeWidth={2.5} /></span>
                <div className={pro.readyText}>
                  <span className={pro.readyKicker}>Ready to add</span>
                  <strong>{activeResult.label}</strong>
                  <span className={pro.readyHint}>Review the pricing below if required, then add it to the quotation.</span>
                </div>
                <div className={pro.readyValue}>
                  <span>Value</span>
                  <strong>₹{Math.round(activeResult.subtotal).toLocaleString('en-IN')}</strong>
                </div>
                <CommonButton variant="primary" size="lg" leadingIcon={<Plus />} onClick={handleAddToQuote}>
                  Add to Quotation
                </CommonButton>
              </div>
            )}

            {/* Pricing appears once there is something to price — before that
                it was a wall of cost fields with nothing selected. */}
            {(hasActivePriced || cartItems.length > 0 || customProducts.length > 0 || quotationMode === 'custom') && (
            <div className={`${styles.sectionPanel} ${pro.panel}`}>
              <StepLabel
                step={pricingStep}
                done={cartItems.length > 0}
                title="Pricing and add to quotation"
                subtitle="Review installation, logistics and margin, then select Add to Quotation. Repeat for each additional product."
              />
              <CostInputsSection
                costInputs={costInputs}
                onChange={(patch) => setCostInputs((c) => ({ ...c, ...patch }))}
                showInstallFabrication={isAv}
                showScaffolding={showScaffolding}
              />

              <CartList
                items={cartItems}
                hasActiveProduct={!!activeResult && activeResult.lineItems.length > 0}
                hideAddButton
                onAdd={handleAddToQuote}
                onRemove={(id) => {
                  setCartItems((prev) => prev.filter((p) => p.id !== id));
                  const domains = new Set(cartItems.filter((p) => p.id !== id).map((i) => i.domainKey));
                  if (domain) domains.add(domain);
                  patchQuotationNumberForDomains([...domains]);
                }}
                onChangeRemark={(id, remark) => {
                  setCartItems((prev) => prev.map((p) => (p.id === id ? { ...p, remark } : p)));
                }}
                onChangeImage={(id, imageUrl) => {
                  setCartItems((prev) => prev.map((p) => (p.id === id ? { ...p, imageUrl } : p)));
                }}
              />

              <DiscountsList
                discounts={discounts}
                onAdd={() => setDiscounts((prev) => [...prev, { id: nextId.current++, label: 'Discount', type: 'percent', value: 0 }])}
                onChangeItem={(id, patch) => setDiscounts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)))}
                onRemove={(id) => setDiscounts((prev) => prev.filter((d) => d.id !== id))}
                canEdit={canEditPricing}
              />
            </div>
            )}

            <div className={`${styles.sectionPanel} ${pro.panel}`}>
              <StepLabel
                step={pricingStep + 1}
                done={customProducts.length > 0}
                title={quotationMode === 'custom' ? 'Custom line items' : 'Additional items (optional)'}
                subtitle="Add items from the Product Master, or enter any item that is not part of the standard catalogue."
              />
              <CustomProductsList quotationDomain={domain}
                products={customProducts}
                onAdd={() => setCustomProducts((prev) => [...prev, { id: nextId.current++, name: '', description: '', unit: '', qty: 1, price: 0, remarks: '' }])}
                onAddFromCatalog={(product) => setCustomProducts((prev) => [...prev, { id: nextId.current++, name: product.name, description: '', unit: '', qty: product.defaultQty || 1, price: product.sellingPrice, remarks: '', productId: product.id }])}
                onChangeItem={(id, patch) => setCustomProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))}
                onRemove={(id) => setCustomProducts((prev) => prev.filter((p) => p.id !== id))}
              />
            </div>
              </>
            )}
          </div>
        )}

        {wizardStep === 1 && (
          <div className={`${historyStyles.wizardCard} ${pro.card}`}>
            <h2 className={`${historyStyles.wizardCardTitle} ${pro.cardTitle}`}><User size={22} /> Client Details</h2>
            <div className={`${historyStyles.wizardCardHint} ${pro.cardHint}`}>Who is this quotation for?</div>
            {matchingClientProjects.length > 0 && (
              <div className={pro.projectMatchHint} role="status">
                <Info size={18} aria-hidden />
                <div>
                  <strong>{details.clientCompany.trim()} already has {matchingClientProjects.length === 1 ? 'a project' : 'other projects'}.</strong>
                  {selectedProject ? ` This quotation is linked to “${selectedProject.project_name || selectedProject.company}”.` : ''} Is it for one of these instead?
                  <ul>
                    {matchingClientProjects.map((p) => (
                      <li key={p.id}>
                        <span>{p.project_name || p.company} — {p.sales_person_name || p.created_by}</span>
                        <button type="button" onClick={() => selectProject(p.id, p)}>Link to this project</button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <QuotationDetailsForm
              details={details}
              onChange={(patch) => setDetails((d) => ({ ...d, ...patch }))}
              onBehalfOptions={onBehalfOptions ?? projectOnBehalfOptions ?? undefined}
              onBehalfHint={!onBehalfOptions && projectOnBehalfOptions ? TECHNICAL_ON_BEHALF_HINT : undefined}
              standardTerms={standardTerms(publicConfig?.quotationTerms, branding?.orgId)}
            />
          </div>
        )}

        {wizardStep === 2 && (
          <div className={`${historyStyles.wizardCard} ${pro.card}`}>
            <h2 className={`${historyStyles.wizardCardTitle} ${pro.cardTitle}`}><Send size={22} /> Review &amp; Send</h2>
            <div className={`${historyStyles.wizardCardHint} ${pro.cardHint}`}>
              {quotationMode === 'proposal'
                ? 'A Proposal has no priced line items — its own uploaded document is the deliverable. Check the details below, then log it.'
                : 'Check the total below, then save and download the client-ready PDF.'}
            </div>

            <div ref={summaryRef}>
              {quotationMode === 'proposal' ? (
                <div className={`${styles.sectionPanel} ${pro.panel}`}>
                  <div className={styles.small}>Kind</div>
                  <div>{proposalValue.kind === 'tender' ? 'Tender Proposal' : proposalValue.kind === 'project' ? 'Project Proposal' : '—'}</div>
                  <div className={styles.small} style={{ marginTop: 8 }}>Client</div>
                  <div>{details.clientCompany || details.clientName || '—'}</div>
                  {proposalValue.kind === 'tender' && (
                    <>
                      <div className={styles.small} style={{ marginTop: 8 }}>Tender Ref Number</div>
                      <div>{proposalValue.tenderRefNumber || '—'}</div>
                      <div className={styles.small} style={{ marginTop: 8 }}>Estimated Value</div>
                      <div>{proposalValue.estimatedValue ? `₹${proposalValue.estimatedValue}` : '—'}</div>
                    </>
                  )}
                  <div className={styles.small} style={{ marginTop: 8 }}>Proposal Value</div>
                  <div>{proposalValue.quoteValue ? `₹${proposalValue.quoteValue}` : '—'}</div>
                  <div className={styles.small} style={{ marginTop: 8 }}>Attachments</div>
                  <div>{proposalValue.attachmentUrls.length ? `${proposalValue.attachmentUrls.length} file(s)` : 'None uploaded'}</div>
                </div>
              ) : (
                <SummaryPanel
                  activeResult={activeResult}
                  cartCount={cartItems.length}
                  cartSubtotal={cartTotal}
                  customProductsTotal={customProductsTotal}
                  totals={composition.totals}
                />
              )}
            </div>

            <div className={`${styles.actions} ${styles.actionsSpaced}`}>
              <CommonButton variant="primary" loading={pdfBusy} loadingLabel="Working…" onClick={handleDownloadPdf}>
                {quotationMode === 'proposal' ? 'Save Proposal' : 'Save & Download PDF'}
              </CommonButton>
              <CommonButton variant="ghost" onClick={handleReset}>
                Start Over
              </CommonButton>
            </div>
            {logStatus && (
              <div className={`${styles.small} ${logStatus.tone === 'success' ? styles.logStatusSuccess : styles.logStatusError}`}>
                {logStatus.text}
              </div>
            )}
            {savedQuotation && (
              <div className={`${styles.small} ${styles.savedQuotationRow}`}>
                {projectId ? (
                  <>
                    <span>
                      Project <Link href={`/projects/${projectId}`}>{projectId}</Link>
                      {selectedProject ? ` · Stage: ${PROJECT_STAGE_LABEL[selectedProject.stage]}` : ''}
                    </span>
                    {/* Technical staff can't create demo requests — the
                        project's sales owner moves it to Demo. */}
                    {!isTechnical && (
                      <CommonButton size="sm" loading={movingToDemo} loadingLabel="Moving…" onClick={handleMoveToDemo}>
                        Move to Demo
                      </CommonButton>
                    )}
                  </>
                ) : (
                  <span>This quotation wasn&apos;t linked to a project — select one above next time to track it through the pipeline.</span>
                )}
              </div>
            )}
          </div>
        )}

        <div className={historyStyles.wizardNav}>
          {/* Where you are + how far — so the bar is never an empty strip with one button. */}
          <div className={historyStyles.wizardNavStatus}>
            <span className={historyStyles.wizardNavIcon}>{WIZARD_STEPS[wizardStep].icon}</span>
            <div className={historyStyles.wizardNavText}>
              <span className={historyStyles.wizardNavKicker}>Step {wizardStep + 1} of {WIZARD_STEPS.length}{autosave.savedAt && !savedQuotation ? ` · Draft auto-saved ${formatDraftTime(autosave.savedAt)}` : ''}</span>
              <strong>{WIZARD_STEPS[wizardStep].label}</strong>
            </div>
            <div className={historyStyles.wizardNavDots} aria-hidden="true">
              {WIZARD_STEPS.map((st, i) => (
                <span key={st.label} className={i < wizardStep ? historyStyles.dotDone : i === wizardStep ? historyStyles.dotNow : ''} />
              ))}
            </div>
          </div>
          <div className={historyStyles.wizardNavActions}>
            {wizardStep > 0 && (
              <CommonButton variant="secondary" size="md" leadingIcon={<ChevronLeft />} onClick={goBack}>Back</CommonButton>
            )}
            {wizardStep === 0 && hasActivePriced && (
              <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={handleAddToQuote}>
                Add to Quotation
              </CommonButton>
            )}
            {wizardStep < WIZARD_STEPS.length - 1 && (
              <CommonButton variant={wizardStep === 0 && hasActivePriced ? 'secondary' : 'primary'} size="md" trailingIcon={<ChevronRight />} onClick={goNext}>
                Next: {WIZARD_STEPS[wizardStep + 1].label}
              </CommonButton>
            )}
          </div>
        </div>
    </div>
  );

  if (embedded) return content;
  return (
    <AppShell title="New Quotation" subtitle="Configure a product, add it to the quote, and generate a client-ready PDF.">
      {content}
    </AppShell>
  );
}

type AiProduct = 'ntra' | 'visitiq' | 'matrixiq' | 'meetiq' | 'ntalk';

const neverChanges = () => () => {};

/** Opens the draft this address belongs to; a different address is a different quotation. */
function QuotationCalculatorWithDraft(props: QuotationCalculatorProps) {
  const slot = quotationDraftSlot(useSearchParams());
  const [round, setRound] = useState(0);
  // Drafts live in the browser, so the server (and hydration) shows the outline.
  const inBrowser = useSyncExternalStore(neverChanges, () => true, () => false);
  if (!inBrowser) return <SkeletonForm fields={6} />;
  return <QuotationCalculatorLoaded key={`${slot}#${round}`} {...props} autosaveKey={draftKey(props.currentUser.id, QUOTATION_DRAFT_FORM, slot)} onStartFresh={() => setRound((r) => r + 1)} />;
}

function QuotationCalculatorLoaded(props: Omit<ContentProps, 'draft'>) {
  const [draft] = useState(() => readDraft<QuotationDraft>(props.autosaveKey));
  return <QuotationCalculatorContent {...props} draft={draft} />;
}

export default function QuotationCalculator({ currentUser, canEditPricing, isPrivileged, embedded }: QuotationCalculatorProps) {
  return (
    <Suspense fallback={<div className={styles.page} />}>
      <QuotationCalculatorWithDraft currentUser={currentUser} canEditPricing={canEditPricing} isPrivileged={isPrivileged} embedded={embedded} />
    </Suspense>
  );
}
