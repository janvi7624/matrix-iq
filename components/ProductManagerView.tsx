'use client';

import { FormEvent, Fragment, useEffect, useState } from 'react';
import { groupFamilies } from '@/lib/productFamily';

import AppShell from './AppShell';
import AdminFeedbackView from './AdminFeedbackView';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import { Check, ChevronDown, Copy, Layers, Lock, MessageSquare, Package, Plus, Sparkles, StickyNote, Trash2, Unlock, Users } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import calcStyles from './calculator.module.css';
import pm from './productManager.module.css';
import { ProductFeedbackFormRecord, ProductFeedbackQuestion, ProductFeedbackQuestionType, ProductFeedbackResponseRecord, ProductManagerNoteRecord, ProductManagerNoteType, ProductManagerRollup, ProductRecord, TeamProductRecord } from '@/lib/types';
import { usePersistentFilter } from '@/lib/persistentFilter';
import RowActions from './ui/RowActions';
import Table, { TableColumn } from './ui/Table';
import StatTile from './ui/StatTile';
import { StatCardGrid } from './ui/StatCard';
import SegmentedToggle from './ui/SegmentedToggle';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import Select from './ui/Select';
import ProductValueBreakdownDrawer from './ProductValueBreakdownDrawer';
import Link from '@/components/ui/AppLink';
import type { ProductCardStats } from '@/lib/product360';
import p360 from './product360.module.css';

const HEALTH_LABEL: Record<ProductCardStats['health'], string> = { good: 'Doing well', watch: 'Needs attention', risk: 'Losing deals', new: 'Not quoted yet' };

interface MyData {
  rollup: ProductManagerRollup | null;
  products: ProductRecord[];
  /**
   * Products the viewer oversees but does not own — their department's, or
   * every product in the organization for a privileged role. Absent (or
   * empty) for an ordinary Product Manager, whose screen is then exactly what
   * it was before this existed.
   */
  teamProducts?: TeamProductRecord[];
  /** Why they are visible: 'department' head, or 'all' as an admin. */
  teamBasis?: 'none' | 'department' | 'all';
  notes: ProductManagerNoteRecord[];
  managesMatrixIq?: boolean;
}

type Tab = 'overview' | 'log' | 'forms' | 'staff';

/**
 * Whose products the grid is showing. Not a filter over one list but two
 * different lists with different meanings, which is why it is a scope switch
 * above the filters rather than another dropdown inside them — "mine" is what
 * the viewer is measured on, "team" is what they oversee.
 */
type Scope = 'mine' | 'team';

const NOTE_LABEL: Record<ProductManagerNoteType, string> = { feedback: 'Feedback received', action: 'Action taken', plan: 'Next plan' };

function newQuestionId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `q-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const BLANK_QUESTION = (): ProductFeedbackQuestion => ({ id: newQuestionId(), label: '', type: 'text' });

function money(n: number): string {
  return n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

export default function ProductManagerView() {
  const [data, setData] = useState<MyData | null>(null);
  const [cardStats, setCardStats] = useState<Map<string, ProductCardStats>>(new Map());
  // Product families (NTRA …) opened on the product grid.
  const [openFamilies, setOpenFamilies] = useState<Set<string>>(() => new Set());
  const toggleFamily = (k: string) => setOpenFamilies((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const [categoryFilter, setCategoryFilter] = useState('');
  const [scope, setScope] = usePersistentFilter<Scope>('productManager.overview.scope', 'mine');
  // Team scope only: narrows to one of several departments the viewer heads.
  const [deptFilter, setDeptFilter] = useState('');
  useEffect(() => {
    fetch('/api/product-manager/cards', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: ProductCardStats[]) => setCardStats(new Map(rows.map((r) => [r.product_id, r]))))
      .catch(() => {});
  }, []);
  const [tab, setTab] = usePersistentFilter<Tab>('productManager.main.tab', 'overview');
  // Pending / Won / Lost tile -> the quotation lines behind it.
  const [valueDetail, setValueDetail] = useState<'pending' | 'won' | 'lost' | null>(null);
  const [showNote, setShowNote] = useState(false);
  const [noteFilter, setNoteFilter] = usePersistentFilter<'all' | ProductManagerNoteType>('productManager.log.noteType', 'all');
  const [productSearch, setProductSearch] = usePersistentFilter('productManager.overview.productSearch', '');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [noteType, setNoteType] = useState<ProductManagerNoteType>('feedback');
  const [noteText, setNoteText] = useState('');
  const [saving, setSaving] = useState(false);

  const [forms, setForms] = useState<ProductFeedbackFormRecord[]>([]);
  const [showBuilder, setShowBuilder] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [questions, setQuestions] = useState<ProductFeedbackQuestion[]>([BLANK_QUESTION()]);
  const [suggestFor, setSuggestFor] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestSource, setSuggestSource] = useState<'ai' | 'rules' | null>(null);
  const [creatingForm, setCreatingForm] = useState(false);
  const [openResponsesFor, setOpenResponsesFor] = useState<string | null>(null);
  const [responses, setResponses] = useState<ProductFeedbackResponseRecord[]>([]);

  async function load() {
    try {
      const response = await fetch('/api/product-manager');
      if (!response.ok) throw new Error(String(response.status));
      setData(await response.json());
      setLoadError('');
    } catch {
      setLoadError('Could not load your products.');
    }
  }

  async function loadForms() {
    try {
      const response = await fetch('/api/product-manager/feedback-forms');
      if (response.ok) setForms(await response.json());
    } catch {
      // Non-fatal — the rest of the page still works without it.
    }
  }

  useEffect(() => {
    load();
    loadForms();
  }, []);

  function updateQuestion(id: string, patch: Partial<ProductFeedbackQuestion>) {
    setQuestions((qs) => qs.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  }

  function removeQuestion(id: string) {
    setQuestions((qs) => qs.filter((q) => q.id !== id));
  }

  async function applySuggestions() {
    const product = data?.products.find((p) => p.id === suggestFor);
    setSuggesting(true);
    setSuggestSource(null);
    try {
      const response = await fetch('/api/product-manager/feedback-forms/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productName: product?.name || '',
          category: product?.category || '',
          pendingValue: data?.rollup?.pending_value || 0,
          wonValue: data?.rollup?.won_value || 0,
          lostValue: data?.rollup?.lost_value || 0
        })
      });
      if (!response.ok) return;
      const { questions: suggestions, source } = await response.json();
      setSuggestSource(source);
      const existingLabels = new Set(questions.map((q) => q.label.trim().toLowerCase()));
      const fresh = (suggestions as ProductFeedbackQuestion[])
        .filter((s) => !existingLabels.has(s.label.trim().toLowerCase()))
        .map((s) => ({ ...s, id: newQuestionId() }));
      setQuestions((qs) => {
        const blankRemoved = qs.filter((q) => q.label.trim());
        return [...blankRemoved, ...fresh];
      });
      if (product) setFormTitle((t) => t || `${product.name} — feedback from the team`);
    } finally {
      setSuggesting(false);
    }
  }

  async function handleCreateForm(e: FormEvent) {
    e.preventDefault();
    const cleanQuestions = questions.filter((q) => q.label.trim());
    if (!formTitle.trim() || !cleanQuestions.length) return;
    setCreatingForm(true);
    try {
      const response = await fetch('/api/product-manager/feedback-forms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: formTitle.trim(), description: formDescription.trim(), questions: cleanQuestions })
      });
      if (response.ok) {
        setFormTitle('');
        setFormDescription('');
        setQuestions([BLANK_QUESTION()]);
        setShowBuilder(false);
        await loadForms();
      }
    } finally {
      setCreatingForm(false);
    }
  }

  async function toggleFormStatus(form: ProductFeedbackFormRecord) {
    await fetch(`/api/product-manager/feedback-forms/${form.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: form.status === 'open' ? 'closed' : 'open' })
    });
    await loadForms();
  }

  async function deleteForm(form: ProductFeedbackFormRecord) {
    await fetch(`/api/product-manager/feedback-forms/${form.id}`, { method: 'DELETE' });
    if (openResponsesFor === form.id) setOpenResponsesFor(null);
    await loadForms();
  }

  async function viewResponses(form: ProductFeedbackFormRecord) {
    if (openResponsesFor === form.id) {
      setOpenResponsesFor(null);
      return;
    }
    const response = await fetch(`/api/product-manager/feedback-forms/${form.id}`);
    setResponses(response.ok ? await response.json() : []);
    setOpenResponsesFor(form.id);
  }

  async function copyLink(id: string) {
    try {
      await navigator.clipboard.writeText(formLink(id));
      setCopiedId(id);
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
    } catch {
      // Clipboard blocked — the field is still selectable.
    }
  }

  function formLink(id: string): string {
    return typeof window !== 'undefined' ? `${window.location.origin}/feedback-forms/${id}` : `/feedback-forms/${id}`;
  }

  async function handleAddNote(e: FormEvent) {
    e.preventDefault();
    if (!noteText.trim()) return;
    setSaving(true);
    try {
      const response = await fetch('/api/product-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: noteType, text: noteText.trim() })
      });
      if (response.ok) {
        setNoteText('');
        setShowNote(false);
        await load();
      }
    } finally {
      setSaving(false);
    }
  }

  const products = data?.products ?? [];
  const notes = data?.notes ?? [];
  const pending = data?.rollup?.pending_value || 0;
  const won = data?.rollup?.won_value || 0;
  const lost = data?.rollup?.lost_value || 0;
  const winRate = won + lost ? Math.round((won / (won + lost)) * 100) : 0;
  const openForms = forms.filter((f) => f.status === 'open').length;
  const totalResponses = forms.reduce((s, f) => s + (f.response_count || 0), 0);

  // Oversight list. Empty for everyone who heads no department, which is the
  // normal case — every `team` branch below then simply never renders and the
  // screen is identical to what it was.
  const teamProducts = data?.teamProducts ?? [];
  const hasTeam = teamProducts.length > 0;
  // An admin sees every product; a department head sees only their own
  // people's. The two differ in wording, not in layout, so the whole screen
  // branches on this one value instead of re-deriving the viewer's role.
  const seesAll = data?.teamBasis === 'all';
  // Most admins manage no product themselves, so "Managed by me" would be an
  // empty grid they have to click past on arrival. When there is nothing of
  // the viewer's own to compare against there is no comparison to offer: the
  // scope collapses to the oversight list and the switch is not drawn at all.
  const ownsNone = products.length === 0;
  // The stored preference can also outlive the seat that justified it, so the
  // effective scope is always re-derived rather than trusted.
  const effScope: Scope = !hasTeam ? 'mine' : ownsNone ? 'team' : scope;
  const showScopeSwitch = hasTeam && !ownsNone;
  const teamDepartments = Array.from(new Set(teamProducts.map((p) => p.department_name).filter(Boolean))).sort();
  const teamOwners = new Set(teamProducts.map((p) => p.manager_id));

  // Team money comes from the per-product card figures, NOT from `rollup` —
  // the rollup is deliberately the viewer's own and nothing else. That means
  // these read 0 until /api/product-manager/cards lands, which is the honest
  // failure mode: a blank figure beats attributing the department's pipeline
  // to the person reading the page.
  const teamTotals = teamProducts.reduce(
    (acc, p) => { const st = cardStats.get(p.id); acc.pending += st?.pending || 0; acc.won += st?.won || 0; acc.quotes += st?.quotes || 0; return acc; },
    { pending: 0, won: 0, quotes: 0 }
  );

  const scopeProducts: (ProductRecord | TeamProductRecord)[] = effScope === 'team' ? teamProducts : products;
  const visibleProducts = scopeProducts.filter((p) => {
    // The product's OWN department, not its manager's — an AV product stays
    // under AV even when the person who manages it sits in AI.
    if (effScope === 'team' && deptFilter && p.department_name !== deptFilter) return false;
    const needle = productSearch.trim().toLowerCase();
    return !needle || [p.name, p.sku, p.category, p.type, p.department_name, p.manager_name].some((v) => (v || '').toLowerCase().includes(needle));
  });
  const visibleNotes = noteFilter === 'all' ? notes : notes.filter((n) => n.type === noteFilter);

  const tabs = [
    { value: 'overview' as Tab, label: <>My Products</> },
    { value: 'log' as Tab, label: <>Feedback &amp; Plan{notes.length ? <span className={pm.tabCount}>{notes.length}</span> : null}</> },
    { value: 'forms' as Tab, label: <>Feedback Forms{forms.length ? <span className={pm.tabCount}>{forms.length}</span> : null}</> },
    ...(data?.managesMatrixIq ? [{ value: 'staff' as Tab, label: <>MatrixIQ Staff Feedback</> }] : [])
  ];


  const noteColumns: TableColumn<ProductManagerNoteRecord>[] = [
    { key: 'type', header: 'Type', headerClassName: pm.cNoteType, render: (n) => <span className={`${pm.noteType} ${pm[`note_${n.type}`]}`}>{NOTE_LABEL[n.type]}</span> },
    { key: 'text', header: 'Note', render: (n) => <span className={pm.clamp2} title={n.text}>{n.text}</span> },
    { key: 'by', header: 'By', headerClassName: pm.cBy, cellClassName: pm.clip, render: (n) => n.created_by || <span className={pm.muted}>—</span> },
    { key: 'date', header: 'Date', headerClassName: pm.cDate, render: (n) => (n.created_at ? new Date(n.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—') }
  ];

  const formColumns: TableColumn<ProductFeedbackFormRecord>[] = [
    {
      key: 'title',
      header: 'Form',
      render: (f) => (
        <div className={pm.twoLine}>
          <span className={pm.title} title={f.title}>{f.title}</span>
          <span className={pm.sub}>{f.questions.length} question{f.questions.length === 1 ? '' : 's'}{f.description ? ` · ${f.description}` : ''}</span>
        </div>
      )
    },
    { key: 'status', header: 'Status', headerClassName: pm.cStatus, render: (f) => <span className={`${pm.pill} ${f.status === 'open' ? pm.pillOn : pm.pillOff}`}>{f.status === 'open' ? 'Open' : 'Closed'}</span> },
    { key: 'responses', header: 'Responses', headerClassName: pm.cNum, render: (f) => <strong className={pm.num}>{f.response_count}</strong> },
    {
      key: 'link',
      header: 'Share link',
      headerClassName: pm.cLink,
      render: (f) => (
        <span className={pm.linkCell}>
          <input className={pm.linkInput} readOnly value={formLink(f.id)} onFocus={(e) => e.target.select()} aria-label={`Share link for ${f.title}`} />
          <CommonButton variant="ghost" size="sm" iconOnly aria-label="Copy link" title="Copy link" onClick={() => copyLink(f.id)}>
            {copiedId === f.id ? <Check /> : <Copy />}
          </CommonButton>
        </span>
      )
    },
    {
      key: 'actions',
      header: '',
      headerClassName: pm.cActions,
      render: (f) => (
        <RowActions
          label={`Actions for ${f.title}`}
          actions={[
            { key: 'responses', label: 'View responses', icon: <MessageSquare />, onClick: () => viewResponses(f) },
            { key: 'status', label: f.status === 'open' ? 'Close form' : 'Reopen form', icon: f.status === 'open' ? <Lock /> : <Unlock />, onClick: () => toggleFormStatus(f) },
            { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => deleteForm(f) }
          ]}
        />
      )
    }
  ];

  const openResponsesForm = forms.find((f) => f.id === openResponsesFor) || null;

  const content = !data ? (
    loadError ? <ErrorState message={loadError} onRetry={load} /> : (
      <>
        <SkeletonStatCards count={4} withIcon={false} />
        <SkeletonTable rows={4} columns={4} />
      </>
    )
  ) : (
    <>
      <div className={pm.tabRow}>
        <SegmentedToggle<Tab> value={tab} onChange={setTab} options={tabs} />
        <span className={pm.grow} />
        {tab === 'log' && (
          <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowNote(true)}>Add Entry</CommonButton>
        )}
        {tab === 'forms' && (
          <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowBuilder(true)}>Create Feedback Form</CommonButton>
        )}
      </div>

      {/* ================= Overview ================= */}
      {tab === 'overview' && (
        <>
          {/* StatCardGrid, not a local grid row. statCard.module.css's .grid
              is a wrapping flex row whose children never shrink below their
              own value — written for exactly this fault ("a fixed track width
              squeezed long values into a narrow card"). The pm.statRow it
              replaced was `repeat(auto-fit, minmax(140px, 1fr))`. That
              minimum is a FIXED 140px, so the seven tracks simply split the
              row evenly — about 177px each on a 1440px screen, where the
              pending amount needs roughly 210px. The tile's own
              `min-width: max(120px, min-content)` then pushed the card wider
              than the track it sat in, so the value ran out to the card's
              border, lost its 20px right padding, and was cut off there by
              .card's `overflow: hidden` (.value is `white-space: nowrap`, so
              it cannot wrap out of trouble). Reproduced at 1280/1366/1440 and
              clean from 1536 up — which is why it looks fine on a big
              monitor and broken on a laptop. */}
          {/* minWidth 140, not the 180 default: seven tiles at 180 do not fit
              a 1366px laptop, so one wrapped alone onto a second line and
              stretched the full width. 140 keeps all seven on one row from
              1280px up, and because the cards are flex-basis:auto the money
              tile still takes the width its value needs — 140 is a floor for
              the short tiles, not a cap on the long one. Checked at 1280,
              1366, 1440, 1536, 1600 and 1920: one row, nothing clipped. */}
          {/* Whose products — only ever shown to someone who actually has a
              team, so an ordinary Product Manager never sees a switch with
              one position. Placed ABOVE the figures, not beside the filters,
              because flipping it changes every number underneath; a control
              that rewrites the stat row belongs upstream of it. */}
          {showScopeSwitch && (
            <div className={pm.scopeRow}>
              <SegmentedToggle<Scope>
                value={effScope}
                onChange={(v) => { setScope(v); setCategoryFilter(''); }}
                options={[
                  {
                    value: 'mine',
                    label: (
                      <span className={pm.scopeTab}>
                        <Package size={14} aria-hidden="true" />
                        Managed by me
                        <span className={pm.scopeCount}>{products.length}</span>
                      </span>
                    )
                  },
                  {
                    value: 'team',
                    label: (
                      <span className={pm.scopeTab}>
                        <Users size={14} aria-hidden="true" />
                        {seesAll ? 'All products' : <>My team&rsquo;s products</>}
                        <span className={pm.scopeCount}>{teamProducts.length}</span>
                      </span>
                    )
                  }
                ]}
              />
            </div>
          )}

          {effScope === 'team' ? (
            <>
              {/* A department head's figures are deliberately NOT the same
                  tiles as a manager's. No win rate and no Lost value: both
                  need the lost side, which the card endpoint doesn't carry,
                  and a half-computed win rate on someone else's products is
                  worse than none. No breakdown drawer either — that route is
                  scoped to the viewer's own quotations by design. */}
              <StatCardGrid minWidth={140}>
                <StatTile label={seesAll ? 'All products' : 'Team products'} value={teamProducts.length} tone="brand" />
                <StatTile label="Product managers" value={teamOwners.size} tone="info" />
                <StatTile label="Open value" value={<span title={`₹${money(teamTotals.pending)}`}>₹{money(teamTotals.pending)}</span>} tone="warning" />
                <StatTile label="Won value" value={<span title={`₹${money(teamTotals.won)}`}>₹{money(teamTotals.won)}</span>} tone="success" />
                <StatTile label="Quotations" value={teamTotals.quotes} />
              </StatCardGrid>
              <p className={pm.scopeNote}>
                <Users size={14} aria-hidden="true" />
                <span>
                  {seesAll ? (
                    <>You see <strong>every product in the organization</strong> as an admin — each belongs to the manager named on its card, and none of their value counts towards your own figures. Open any one to see its full history; manage the products themselves in Product Master.</>
                  ) : (
                    <>You see these as <strong>head of {teamDepartments.length === 1 ? teamDepartments[0] : `${teamDepartments.length} departments`}</strong> — they belong to the managers named on each card, and none of their value counts towards your own figures. Open any one to see its full history; nothing here is yours to edit.</>
                  )}
                </span>
              </p>
            </>
          ) : (
          <StatCardGrid minWidth={140}>
            <StatTile label="My products" value={products.length} tone="brand" />
            <StatTile label="Pending value" value={<span title={`₹${money(pending)}`}>₹{money(pending)}</span>} tone="warning" onClick={pending ? () => setValueDetail('pending') : undefined} />
            <StatTile label="Won value" value={<span title={`₹${money(won)}`}>₹{money(won)}</span>} tone="success" onClick={won ? () => setValueDetail('won') : undefined} />
            <StatTile label="Lost value" value={<span title={`₹${money(lost)}`}>₹{money(lost)}</span>} tone={lost ? 'danger' : 'default'} onClick={lost ? () => setValueDetail('lost') : undefined} />
            <StatTile label="Win rate" value={`${winRate}%`} tone={winRate >= 50 ? 'success' : 'default'} />
            <StatTile label="Open forms" value={openForms} tone="info" onClick={() => setTab('forms')} />
            <StatTile label="Form responses" value={totalResponses} onClick={() => setTab('forms')} />
          </StatCardGrid>
          )}
          {valueDetail && (
            <ProductValueBreakdownDrawer
              url={`/api/product-manager/breakdown?bucket=${valueDetail}`}
              title={`${{ pending: 'Pending', won: 'Won', lost: 'Lost' }[valueDetail]} value — ₹${money({ pending, won, lost }[valueDetail])}`}
              onClose={() => setValueDetail(null)}
            />
          )}

          {/* Pending / Won / Lost as one split bar. Own scope only — it is a
              picture of the viewer's own pipeline. */}
          {effScope === 'mine' && pending + won + lost > 0 && (
            <section className={pm.splitPanel}>
              <div className={pm.splitBar} role="img" aria-label={`Pending ₹${money(pending)}, won ₹${money(won)}, lost ₹${money(lost)}`}>
                <span className={pm.splitPending} style={{ flexGrow: pending }} />
                <span className={pm.splitWon} style={{ flexGrow: won }} />
                <span className={pm.splitLost} style={{ flexGrow: lost }} />
              </div>
              <div className={pm.splitLegend}>
                <span><i className={pm.splitPending} /> Pending {Math.round((pending / (pending + won + lost)) * 100)}%</span>
                <span><i className={pm.splitWon} /> Won {Math.round((won / (pending + won + lost)) * 100)}%</span>
                <span><i className={pm.splitLost} /> Lost {Math.round((lost / (pending + won + lost)) * 100)}%</span>
              </div>
            </section>
          )}

          <FilterBar>
            <SearchInput
              placeholder={effScope === 'team' ? 'Search product, SKU, category, manager…' : 'Search product, SKU, category…'}
              value={productSearch}
              onChange={(v) => setProductSearch(v)}
            />
            {/* Categories come from the list on screen, not always from
                `products` — in team scope the owner's categories are the ones
                that can match, and offering the viewer's own would list
                options that filter everything away. */}
            <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {Array.from(new Set(scopeProducts.map((p) => p.category).filter(Boolean))).sort().map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            {/* Only worth a control when the viewer heads more than one. */}
            {effScope === 'team' && teamDepartments.length > 1 && (
              <Select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} aria-label="Department">
                <option value="">{seesAll ? 'All departments' : 'All my departments'}</option>
                {teamDepartments.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </Select>
            )}
          </FilterBar>
          <p className={pm.intro}>
            {effScope === 'team'
              ? 'Click a product to see everything about it — quotations, projects, demos, orders, TMS, marketing and support. Viewing only; the manager named on the card owns it.'
              : 'Click a product to see everything about it — quotations, projects, demos, orders, TMS, marketing and support.'}
          </p>
          {visibleProducts.filter((p) => !categoryFilter || p.category === categoryFilter).length === 0 ? (
            <EmptyState
              icon={effScope === 'team' ? Users : Package}
              title={scopeProducts.length === 0 ? (effScope === 'team' ? (seesAll ? 'No products yet' : 'Nobody in your team manages a product yet') : 'No products yet') : 'No products match'}
              message={
                scopeProducts.length === 0
                  ? effScope === 'team'
                    ? seesAll
                      ? 'Add the first one in Product Master (Admin).'
                      : 'Products appear here once someone in your department is made a product\u2019s manager in Product Master (Admin).'
                    : 'Products are added from the Product Master screen (Admin) — whoever creates one becomes its Product Manager.'
                  : 'Try another search.'
              }
            />
          ) : (
            <div className={p360.cards}>
              {(() => {
                const renderCard = (p: ProductRecord) => {
                  const st = cardStats.get(p.id);
                  const price = Number((p as unknown as { selling_price?: number; sellingPrice?: number }).selling_price ?? (p as unknown as { sellingPrice?: number }).sellingPrice ?? 0);
                  const image = (p as unknown as { image_url?: string; imageUrl?: string }).image_url || (p as unknown as { imageUrl?: string }).imageUrl || '';
                  return (
                    <Link key={p.id} href={`/product-manager/${p.id}`} className={p360.card}>
                      <div className={p360.cardTop}>
                        <span className={p360.cardImg}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {image ? <img src={image} alt="" /> : <Package size={20} aria-hidden="true" />}
                        </span>
                        <span className={p360.cardMain}>
                          <div className={p360.cardName}>{p.name}</div>
                          <div className={p360.cardCat}>{[p.category, p.sku].filter(Boolean).join(' · ') || '—'}</div>
                          {/* Whose it is, on the card itself — the one thing
                              that must never be ambiguous in team scope. Not
                              rendered at all in own scope, where every card
                              is the viewer's and a row repeating their own
                              name on each one is noise. */}
                          {effScope === 'team' && (
                            <div className={p360.cardOwner}>
                              <Users size={12} aria-hidden="true" />
                              <span>{p.manager_name || 'Unassigned'}</span>
                              {p.department_name && <em>{p.department_name}</em>}
                            </div>
                          )}
                        </span>
                        {price > 0 && <span className={p360.cardPrice}>₹{money(price)}</span>}
                      </div>
                      <div className={p360.cardStats}>
                        <div><span>Open</span><strong>₹{money(st?.pending || 0)}</strong></div>
                        <div><span>Won</span><strong>₹{money(st?.won || 0)}</strong></div>
                        <div><span>Projects</span><strong>{st?.projects ?? 0}</strong></div>
                      </div>
                      <div className={p360.cardFoot}>
                        <span className={`${p360.health} ${p360[`h_${st?.health || 'new'}`]}`}>{HEALTH_LABEL[st?.health || 'new']}</span>
                        <span>{st?.quotes ?? 0} quotation{st?.quotes === 1 ? '' : 's'} ›</span>
                      </div>
                    </Link>
                  );
                };
                const list = visibleProducts.filter((p) => !categoryFilter || p.category === categoryFilter);
                // A product line sold as packages (NTRA …) shows as ONE card; click it for the packages.
                return groupFamilies(list, (p) => p.name, (p) => p.category || '').map((entry) => {
                  if (entry.kind === 'single') return renderCard(entry.item);
                  const fam = entry.family;
                  const isOpen = openFamilies.has(fam.key) || !!productSearch.trim();
                  const sum = fam.items.reduce(
                    (acc, p) => { const st = cardStats.get(p.id); acc.pending += st?.pending || 0; acc.won += st?.won || 0; acc.projects += st?.projects || 0; acc.quotes += st?.quotes || 0; return acc; },
                    { pending: 0, won: 0, projects: 0, quotes: 0 }
                  );
                  return (
                    <Fragment key={fam.key}>
                      <button type="button" className={`${p360.card} ${p360.familyCard} ${isOpen ? p360.familyCardOpen : ''}`} aria-expanded={isOpen} onClick={() => toggleFamily(fam.key)}>
                        <div className={p360.cardTop}>
                          <span className={p360.cardImg}><Layers size={20} aria-hidden="true" /></span>
                          <span className={p360.cardMain}>
                            <div className={p360.cardName}>{fam.name}</div>
                            <div className={p360.cardCat}>{[fam.items[0].category, `${fam.items.length} packages`].filter(Boolean).join(' · ')}</div>
                          </span>
                        </div>
                        <div className={p360.cardStats}>
                          <div><span>Open</span><strong>₹{money(sum.pending)}</strong></div>
                          <div><span>Won</span><strong>₹{money(sum.won)}</strong></div>
                          <div><span>Projects</span><strong>{sum.projects}</strong></div>
                        </div>
                        <div className={p360.cardFoot}>
                          <span>{sum.quotes} quotation{sum.quotes === 1 ? '' : 's'}</span>
                          <span className={p360.familyToggle}>{isOpen ? 'Hide packages' : 'Show packages'} <ChevronDown size={14} /></span>
                        </div>
                      </button>
                      {isOpen && (
                        <div className={p360.familyRow}>
                          <div className={p360.familyRowHead}>{fam.name} packages</div>
                          <div className={p360.cards}>{fam.items.map(renderCard)}</div>
                        </div>
                      )}
                    </Fragment>
                  );
                });
              })()}
            </div>
          )}
        </>
      )}

      {/* ================= Feedback & Plan log ================= */}
      {tab === 'log' && (
        <>
          <StatCardGrid>
            <StatTile label="All entries" value={notes.length} onClick={() => setNoteFilter('all')} active={noteFilter === 'all'} />
            <StatTile label={NOTE_LABEL.feedback} value={notes.filter((n) => n.type === 'feedback').length} tone="info" onClick={() => setNoteFilter((c) => (c === 'feedback' ? 'all' : 'feedback'))} active={noteFilter === 'feedback'} />
            <StatTile label={NOTE_LABEL.action} value={notes.filter((n) => n.type === 'action').length} tone="success" onClick={() => setNoteFilter((c) => (c === 'action' ? 'all' : 'action'))} active={noteFilter === 'action'} />
            <StatTile label={NOTE_LABEL.plan} value={notes.filter((n) => n.type === 'plan').length} tone="brand" onClick={() => setNoteFilter((c) => (c === 'plan' ? 'all' : 'plan'))} active={noteFilter === 'plan'} />
          </StatCardGrid>
          <Table
            columns={noteColumns}
            rows={visibleNotes}
            rowKey={(n) => n.id}
            tableClassName={pm.fitTable}
            empty={<EmptyState icon={StickyNote} title="No entries yet" message="Log feedback you heard, actions you took, and your next plan." />}
          />
        </>
      )}

      {/* ================= Feedback forms ================= */}
      {tab === 'forms' && (
        <>
          <p className={pm.intro}>Ask the internal team for feedback on your product — build a quick form, share the link, and see every answer collected here.</p>
          <Table
            columns={formColumns}
            rows={forms}
            rowKey={(f) => f.id}
            tableClassName={pm.fitTable}
            empty={<EmptyState icon={MessageSquare} title="No feedback forms yet" message="Create a form and share its link with the team." />}
          />
        </>
      )}

      {/* ================= MatrixIQ staff feedback ================= */}
      {tab === 'staff' && data.managesMatrixIq && (
        <>
          <p className={pm.intro}>Every response from the staff feedback drive on MatrixIQ, with names — you see it as the MatrixIQ product&apos;s manager.</p>
          <AdminFeedbackView endpoint="/api/product-manager/matrixiq-feedback" embedded />
        </>
      )}

      {/* ---- Add log entry ---- */}
      {showNote && (
        <Modal
          title="Add entry"
          ariaLabel="Add a feedback or plan entry"
          onClose={() => !saving && setShowNote(false)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowNote(false)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="pm-note-form" variant="primary" leadingIcon={<Plus />} loading={saving} loadingLabel="Saving…">Add Entry</CommonButton>
            </>
          }
        >
          <form id="pm-note-form" className={pm.modalForm} onSubmit={handleAddNote}>
            <div className={pm.typePicker} role="radiogroup" aria-label="Entry type">
              {(Object.keys(NOTE_LABEL) as ProductManagerNoteType[]).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={noteType === t} className={`${pm.typeOption} ${pm[`note_${t}`]} ${noteType === t ? pm.typeOptionOn : ''}`} onClick={() => setNoteType(t)}>
                  {NOTE_LABEL[t]}
                </button>
              ))}
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="pm-note-text">Notes</label>
              <textarea id="pm-note-text" className={calcStyles.formControl} value={noteText} onChange={(e) => setNoteText(e.target.value)} rows={4} required autoFocus />
            </div>
          </form>
        </Modal>
      )}

      {/* ---- Form builder ---- */}
      {showBuilder && (
        <Modal
          title="Create feedback form"
          ariaLabel="Create a feedback form"
          size="wide"
          onClose={() => !creatingForm && setShowBuilder(false)}
          dismissible={!creatingForm}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowBuilder(false)} disabled={creatingForm}>Cancel</CommonButton>
              <CommonButton type="submit" form="pm-form-builder" variant="primary" leadingIcon={<Plus />} loading={creatingForm} loadingLabel="Creating…">Create Form</CommonButton>
            </>
          }
        >
          <form id="pm-form-builder" className={pm.modalForm} onSubmit={handleCreateForm}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Form title *</label>
              <input className={calcStyles.formControl} value={formTitle} onChange={(e) => setFormTitle(e.target.value)} placeholder="e.g. LED Display — feedback from sales team" required autoFocus />
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Description (optional)</label>
              <input className={calcStyles.formControl} value={formDescription} onChange={(e) => setFormDescription(e.target.value)} />
            </div>

            <div className={pm.suggestBox}>
              <div className={pm.suggestRow}>
                <Select value={suggestFor} onChange={(e) => setSuggestFor(e.target.value)} aria-label="Suggest questions for which product">
                  <option value="">Suggest questions for a product…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
                <CommonButton variant="secondary" leadingIcon={suggesting ? undefined : <Sparkles />} disabled={!suggestFor || suggesting} onClick={applySuggestions}>
                  {suggesting ? 'Thinking…' : 'Suggest Questions'}
                </CommonButton>
              </div>
              {suggestSource && (
                <span className={pm.sub}>
                  {suggestSource === 'ai' ? 'Suggested by AI based on this product and its usage data.' : 'Suggested from the built-in question bank (AI suggestions unavailable right now).'}
                </span>
              )}
            </div>

            <ol className={pm.questions}>
              {questions.map((q, i) => (
                <li key={q.id} className={pm.question}>
                  <span className={pm.qIndex}>{i + 1}</span>
                  <div className={pm.qBody}>
                    <input className={calcStyles.formControl} value={q.label} onChange={(e) => updateQuestion(q.id, { label: e.target.value })} placeholder="e.g. Is the pricing competitive?" aria-label={`Question ${i + 1}`} />
                    <div className={pm.qMeta}>
                      <Select value={q.type} onChange={(e) => updateQuestion(q.id, { type: e.target.value as ProductFeedbackQuestionType })} aria-label="Answer type">
                        <option value="text">Text answer</option>
                        <option value="rating">Rating (1-5)</option>
                        <option value="choice">Multiple choice</option>
                      </Select>
                      {q.type === 'choice' && (
                        <input
                          className={calcStyles.formControl}
                          value={(q.options || []).join(', ')}
                          onChange={(e) => updateQuestion(q.id, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })}
                          placeholder="Options, comma separated"
                          aria-label="Options"
                        />
                      )}
                    </div>
                  </div>
                  <CommonButton variant="ghost" size="sm" iconOnly aria-label={`Remove question ${i + 1}`} title="Remove question" onClick={() => removeQuestion(q.id)}>
                    <Trash2 />
                  </CommonButton>
                </li>
              ))}
            </ol>
            <CommonButton variant="secondary" leadingIcon={<Plus />} onClick={() => setQuestions((qs) => [...qs, BLANK_QUESTION()])}>Add Question</CommonButton>
          </form>
        </Modal>
      )}

      {/* ---- Responses ---- */}
      {openResponsesForm && (
        <Modal title={`Responses — ${openResponsesForm.title}`} ariaLabel="Form responses" size="wide" onClose={() => setOpenResponsesFor(null)}>
          {responses.length === 0 ? (
            <p className={pm.muted}>No responses yet.</p>
          ) : (
            <ul className={pm.responses}>
              {responses.map((r) => (
                <li key={r.id} className={pm.response}>
                  <div className={pm.responseHead}>
                    <strong>{r.respondent_name || 'Unknown'}</strong>
                    <span className={pm.sub}>{new Date(r.submitted_at).toLocaleString('en-IN')}</span>
                  </div>
                  <dl className={pm.answers}>
                    {openResponsesForm.questions.map((q) => (
                      <div key={q.id}>
                        <dt>{q.label}</dt>
                        <dd>{r.answers[q.id] ?? '—'}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </>
  );

  return (
    <AppShell title="My Products" subtitle="Products you created, their Pending/Won/Lost value, and your feedback/action/plan log">
      {content}
    </AppShell>
  );
}
