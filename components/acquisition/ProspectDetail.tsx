'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRightLeft, Building2, CheckCircle2, ClipboardCopy, FileText, Gauge, History, MessageSquareReply, Microscope, PackageSearch, Pencil, Sparkles, Trash2, Users } from 'lucide-react';
import AppShell from '../AppShell';
import { AiNotice, AiSection } from '../ai/AiUi';
import CommonButton from '../ui/CommonButton';
import Input from '../ui/Input';
import Select from '../ui/Select';
import Textarea from '../ui/Textarea';
import Modal from '../ui/Modal';
import { SkeletonRows } from '../ui/Skeleton';
import { useToast } from '../ui/ToastProvider';
import ContactsSection, { type SavedContact } from './ContactsSection';
import LogReplyModal from './LogReplyModal';
import { ClientChip, ProspectFields, StatusChip } from './AcquisitionWorkspace';
import styles from './acquisition.module.css';
import { usePrompt } from '@/components/ui/PromptDialog';
import { followUpsHeld, NOT_NOW_PAUSE_DAYS, REPLY_LABEL, type LoggedReply } from '@/lib/acquisition/reply';

interface Insight {
  id: string;
  data_class: 'fixture' | 'real_lead';
  payload: Record<string, unknown>;
  review: Review | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_by_name: string | null;
  created_at: string;
  run_provider: string | null;
  run_model: string | null;
  run_cost_usd: string | null;
  run_tokens: number | null;
  run_usage_unknown: boolean | null;
}
interface Review { decisions: Record<string, 'accepted' | 'rejected'>; added: { productId: string; productName: string; note: string }[]; note: string }
interface Candidate { productId: string; productName: string; productCategory: string; relevance: number; confidence: string; rationale: string; evidence: { source: string; quote: string }[] }
interface Pitch {
  id: string; version: number; subject: string; body: string; origin: 'ai' | 'manual'; status: string; created_by_id: string; created_by_name: string | null;
  submitted_at: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string; created_at: string; run_cost_usd: string | null;
}
interface ClientCtx { projectCount: number; statusCounts: Record<string, number>; productsSupplied: string[]; owners: string[]; firstProjectAt: string; lastActivityAt: string }
interface Detail {
  prospect: {
    id: string; company_name: string; website: string; industry: string; city: string; country: string; company_size: string; notes: string;
    source: string; client_context: ClientCtx | null; status: string; converted_lead_id: string | null; converted_at: string | null; created_by_name: string | null; created_at: string;
  };
  insights: { research?: Insight; score?: Insight; match?: Insight };
  pitches: Pitch[];
  activity: { at: string; by: string; action: string; remarks: string }[];
  reply: LoggedReply | null;
  /** null when this database has no contacts table yet. */
  contacts: SavedContact[] | null;
  products: { id: string; name: string; category: string }[];
  permissions: { view: boolean; edit: boolean; run_ai: boolean; review: boolean; approve: boolean; convert: boolean; clientMaster?: boolean };
  viewer: { userId: string };
  usdToInrRate?: number;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data as T;
}

// AI costs are recorded in USD per call; shown in ₹ at the AI Settings rate.
const DEFAULT_INR_RATE = 95;
export function inrCost(usd: number | string | null | undefined, rate?: number): string {
  const r = rate && rate > 0 ? rate : DEFAULT_INR_RATE;
  const inr = Number(usd) * r;
  if (!Number.isFinite(inr)) return 'cost n/a';
  return `₹${inr < 1 ? inr.toFixed(2) : inr.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function Provenance({ i, rate }: { i: Insight; rate?: number }) {
  const cost = i.run_cost_usd != null ? inrCost(i.run_cost_usd, rate) : 'cost n/a';
  return (
    <div className={styles.provenance}>
      AI result · {i.run_provider || 'provider ?'} {i.run_model || ''} · {cost}{i.run_usage_unknown ? ' (usage unknown)' : ''} · {i.created_by_name || 'someone'} ·{' '}
      {new Date(i.created_at).toLocaleString()}
    </div>
  );
}

export default function ProspectDetail({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState('');
  const [running, setRunning] = useState('');
  const [aiError, setAiError] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [replying, setReplying] = useState(false);

  const load = useCallback(async () => {
    try {
      setD(await call<Detail>(`/api/acquisition/prospects/${id}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const runAi = async (kind: 'research' | 'score' | 'match') => {
    setRunning(kind);
    setAiError((a) => ({ ...a, [kind]: '' }));
    try {
      await call(`/api/acquisition/prospects/${id}/ai`, { method: 'POST', body: JSON.stringify({ kind }) });
      await load();
    } catch (e) {
      setAiError((a) => ({ ...a, [kind]: (e as Error).message }));
    } finally {
      setRunning('');
    }
  };

  // One AI call: research, score, product match and a pitch draft (lib/acquisition/autoPipeline.ts).
  const runAuto = async () => {
    setRunning('auto');
    setAiError((a) => ({ ...a, auto: '' }));
    try {
      const r = await call<{ pitchId: string | null; note: string }>(`/api/acquisition/prospects/${id}/auto`, { method: 'POST' });
      if (r.pitchId) toast.success('Done — research, score, products and a pitch draft are ready below.');
      else toast.success(r.note || 'Done.');
      await load();
    } catch (e) {
      setAiError((a) => ({ ...a, auto: (e as Error).message }));
    } finally {
      setRunning('');
    }
  };

  if (err) return <AppShell title="Prospect" subtitle="AI Client Acquisition"><div className={styles.error}>{err}</div></AppShell>;
  if (!d) return <AppShell title="Prospect" subtitle="AI Client Acquisition"><SkeletonRows rows={6} /></AppShell>;

  const { prospect: p, insights, permissions: perm } = d;
  const converted = p.status === 'converted';
  const research = insights.research?.payload as { summary?: string; findings?: { finding: string; evidence: string }[]; unknowns?: string[]; generalContext?: string; droppedUngrounded?: number } | undefined;
  const score = insights.score?.payload as { value?: number; band?: string; qualified?: boolean; completeness?: number; criteria?: { criterion: string; rating: number; reasoning: string; evidence: string }[]; droppedUngrounded?: number } | undefined;
  const approvedPitch = d.pitches.find((x) => x.status === 'approved');

  const del = async () => {
    if (!confirm(`Delete ${p.company_name}? Its research, scores and pitches go with it, and its contacts are erased for good.`)) return;
    try {
      await call(`/api/acquisition/prospects/${id}`, { method: 'DELETE' });
      toast.success('Prospect deleted.');
      router.push('/acquisition');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <AppShell
      title={p.company_name}
      subtitle="AI Client Acquisition · prospect"
      headerActions={[{ key: 'back', label: 'All prospects', href: '/acquisition', variant: 'ghost' }]}
    >
      <div className={styles.stack}>
        <div className={styles.actions}>
          <StatusChip status={p.status} />
          {p.source === 'client_master' && <ClientChip />}
          <span className={styles.muted}>Added by {p.created_by_name || '—'} on {new Date(p.created_at).toLocaleDateString()} · source: {p.source}</span>
          {perm.run_ai && !converted && (
            <CommonButton size="sm" variant="primary" leadingIcon={<Sparkles size={14} />} loading={running === 'auto'} disabled={!!running} onClick={runAuto} style={{ marginLeft: 'auto' }}
              title="Research, score, match products and draft a pitch in one AI call">
              Auto-pitch
            </CommonButton>
          )}
        </div>
        {aiError.auto && <AiNotice tone="error">{aiError.auto}</AiNotice>}
        {p.client_context && (
          <AiSection icon={Users} title="Existing client" description="From Client Master at the time this prospect was added. The AI sees this and suggests products they do not have yet.">
            <div className={styles.body}>
              <dl className={styles.facts}>
                <dt>Projects</dt><dd>{p.client_context.projectCount} ({Object.entries(p.client_context.statusCounts).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ')})</dd>
                <dt>Already supplied</dt><dd>{p.client_context.productsSupplied.join(', ') || 'None recorded'}</dd>
                <dt>Owner(s)</dt><dd>{p.client_context.owners.join(', ') || '—'}</dd>
                <dt>Client since</dt><dd>{p.client_context.firstProjectAt ? new Date(p.client_context.firstProjectAt).toLocaleDateString() : '—'}</dd>
              </dl>
            </div>
          </AiSection>
        )}

        <div className={styles.two}>
          <AiSection icon={Building2} title="Company" aside={perm.edit && !converted ? (
            <div className={styles.actions}>
              <CommonButton size="sm" variant="ghost" leadingIcon={<Pencil size={14} />} onClick={() => setEditing(true)}>Edit</CommonButton>
              <CommonButton size="sm" variant="ghost" leadingIcon={<Trash2 size={14} />} onClick={del}>Delete</CommonButton>
            </div>) : undefined}>
            <div className={styles.body}>
              <dl className={styles.facts}>
                <dt>Website</dt><dd>{p.website || '—'}</dd>
                <dt>Industry</dt><dd>{p.industry || '—'}</dd>
                <dt>Location</dt><dd>{[p.city, p.country].filter(Boolean).join(', ') || '—'}</dd>
                <dt>Size</dt><dd>{p.company_size || '—'}</dd>
                <dt>Notes</dt><dd>{p.notes || '—'}</dd>
              </dl>
            </div>
          </AiSection>
          <AiSection icon={History} title="History" description="Audit trail for this prospect.">
            <ul className={styles.activity}>
              {d.activity.length ? d.activity.slice(0, 12).map((a, i) => (
                <li key={i}><strong>{a.action}</strong>{a.remarks ? ` — ${a.remarks}` : ''}<div className={styles.muted}>{a.by} · {new Date(a.at).toLocaleString()}</div></li>
              )) : <li className={styles.muted}>No history yet.</li>}
            </ul>
          </AiSection>
        </div>

        {converted && (
          <AiSection icon={MessageSquareReply} title="Reply" description="Record how they answered. MatrixIQ does not read your mailbox."
            aside={perm.edit ? <CommonButton size="sm" variant={d.reply ? 'ghost' : 'primary'} leadingIcon={<MessageSquareReply size={14} />} onClick={() => setReplying(true)}>{d.reply ? 'Log another reply' : 'Log reply'}</CommonButton> : undefined}>
            <div className={styles.body}>
              {d.reply ? (
                <>
                  <div className={styles.actions}>
                    <span className={`${styles.chip} ${styles[`chip_${d.reply.outcome}`] || ''}`}>{REPLY_LABEL[d.reply.outcome]}</span>
                    <span className={styles.muted}>Logged by {d.reply.by} on {new Date(d.reply.at).toLocaleString()}</span>
                  </div>
                  <span className={styles.muted}>
                    {d.reply.outcome !== 'not_now' ? 'Automatic follow-up drafts are stopped.'
                      : followUpsHeld(d.reply) ? `Automatic follow-up drafts are paused for ${NOT_NOW_PAUSE_DAYS} days from that date.` : 'The pause is over, so follow-up drafts can start again.'}
                  </span>
                </>
              ) : <span className={styles.muted}>No reply logged yet. Without one, MatrixIQ drafts follow-ups for approval.</span>}
            </div>
          </AiSection>
        )}

        {d.contacts && <ContactsSection prospectId={id} contacts={d.contacts} canEdit={perm.edit} converted={converted} reload={load}
          pitch={p.source === 'client_master' ? null : approvedPitch ?? null} />}

        <AiSection icon={Microscope} title="1 · Research" description="Built only from the information recorded above — no web lookup. Every finding quotes its evidence."
          aside={perm.run_ai && !converted ? <CommonButton size="sm" variant={research ? 'ghost' : 'primary'} leadingIcon={<Sparkles size={14} />} loading={running === 'research'} disabled={!!running} onClick={() => runAi('research')}>{research ? 'Re-run' : 'Run research'}</CommonButton> : undefined}>
          <div className={styles.body}>
            {aiError.research && <AiNotice tone="error">{aiError.research}</AiNotice>}
            {research && insights.research ? (
              <>
                <p style={{ margin: 0 }}>{research.summary}</p>
                {(research.findings || []).map((f, i) => (
                  <div key={i} className={styles.finding}>{f.finding}<span className={styles.quote}>“{f.evidence}”</span></div>
                ))}
                {!!research.unknowns?.length && <div><span className={styles.label}>Not known yet</span><ul style={{ margin: 0 }}>{research.unknowns.map((u, i) => <li key={i} className={styles.muted}>{u}</li>)}</ul></div>}
                {research.generalContext && <div><span className={styles.label}>General industry context (model knowledge — not facts about this company)</span><span className={styles.muted}>{research.generalContext}</span></div>}
                {!!research.droppedUngrounded && <span className={styles.muted}>{research.droppedUngrounded} claim(s) without verifiable evidence were discarded.</span>}
                <Provenance i={insights.research} rate={d.usdToInrRate} />
              </>
            ) : !aiError.research && <span className={styles.muted}>Not researched yet.</span>}
          </div>
        </AiSection>

        <AiSection icon={Gauge} title="2 · Qualification score" description="The model rates four criteria with evidence; the weights and the band are fixed rules (unsupported ratings count as zero)."
          aside={perm.run_ai && !converted ? <CommonButton size="sm" variant={score ? 'ghost' : 'primary'} leadingIcon={<Sparkles size={14} />} loading={running === 'score'} disabled={!!running} onClick={() => runAi('score')}>{score ? 'Re-score' : 'Score'}</CommonButton> : undefined}>
          <div className={styles.body}>
            {aiError.score && <AiNotice tone="error">{aiError.score}</AiNotice>}
            {score && insights.score ? (
              <>
                <div className={styles.actions}>
                  <span className={styles.scoreBig}>{score.value}</span>
                  <span className={`${styles.chip} ${styles[`chip_${score.band}`] || ''}`}>{score.band}</span>
                  <span className={`${styles.chip} ${score.qualified ? styles.chip_qualified : styles.chip_disqualified}`}>{score.qualified ? 'Qualified' : 'Not qualified'}</span>
                  <span className={styles.muted}>Data completeness {Math.round((score.completeness || 0) * 100)}%</span>
                </div>
                {(score.criteria || []).map((c) => (
                  <div key={c.criterion} className={styles.finding}>
                    <strong>{c.criterion.replace('_', ' ')}</strong> — {c.rating}/3
                    <div className={styles.bar} style={{ margin: '6px 0' }}><div className={styles.barFill} style={{ width: `${(c.rating / 3) * 100}%` }} /></div>
                    <span className={styles.muted}>{c.reasoning}</span>
                    {c.evidence && <span className={styles.quote}>“{c.evidence}”</span>}
                  </div>
                ))}
                <Provenance i={insights.score} rate={d.usdToInrRate} />
              </>
            ) : !aiError.score && <span className={styles.muted}>Not scored yet.</span>}
          </div>
        </AiSection>

        <MatchSection key={`${insights.match?.id ?? 'none'}:${insights.match?.reviewed_at ?? ''}`} d={d} running={running} runAi={runAi} error={aiError.match} reload={load} />

        <PitchSection d={d} reload={load} />

        <AiSection icon={ArrowRightLeft} title="5 · Hand over to CRM" description="Creates (or merges into) a lead in Lead Capture. Requires an approved pitch.">
          <div className={styles.body}>
            {converted ? (
              <AiNotice tone="ok">Converted on {new Date(p.converted_at!).toLocaleString()}. <a href="/leads">Open Leads</a></AiNotice>
            ) : !approvedPitch ? (
              <span className={styles.muted}>Approve a pitch first.</span>
            ) : perm.convert ? (
              <div className={styles.actions}><CommonButton variant="primary" leadingIcon={<ArrowRightLeft size={15} />} onClick={() => setConverting(true)}>Convert to CRM lead</CommonButton></div>
            ) : <span className={styles.muted}>You do not have conversion rights.</span>}
          </div>
        </AiSection>
      </div>

      {editing && <EditModal d={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); }} />}
      {replying && <LogReplyModal prospectId={id} onClose={() => setReplying(false)} onDone={() => { setReplying(false); void load(); }} />}
      {converting && <ConvertModal id={id} saved={d.contacts ?? []} fromClient={p.source === 'client_master' && !!perm.clientMaster} onClose={() => setConverting(false)} onDone={() => { setConverting(false); void load(); }} />}
    </AppShell>
  );
}

function MatchSection({ d, running, runAi, error, reload }: { d: Detail; running: string; runAi: (k: 'match') => void; error?: string; reload: () => Promise<void> }) {
  const toast = useToast();
  const ins = d.insights.match;
  const candidates = ((ins?.payload as { candidates?: Candidate[] })?.candidates) || [];
  const dropped = ins?.payload as { droppedUnknownProduct?: number; droppedUngrounded?: number } | undefined;
  // Initialised from the stored review; the parent remounts this section (key)
  // whenever a new match or a new review arrives.
  const [decisions, setDecisions] = useState<Record<string, 'accepted' | 'rejected'>>(() => ins?.review?.decisions || {});
  const [added, setAdded] = useState<{ productId: string; note: string }[]>(() => (ins?.review?.added || []).map((a) => ({ productId: a.productId, note: a.note })));
  const [addId, setAddId] = useState('');
  const [addNote, setAddNote] = useState('');
  const [busy, setBusy] = useState(false);
  const converted = d.prospect.status === 'converted';

  const save = async () => {
    setBusy(true);
    try {
      await call(`/api/acquisition/prospects/${d.prospect.id}/match-review`, { method: 'PUT', body: JSON.stringify({ insightId: ins!.id, decisions, added, note: '' }) });
      toast.success('Product match reviewed.');
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const name = (pid: string) => d.products.find((x) => x.id === pid)?.name || 'Product';

  return (
    <AiSection icon={PackageSearch} title="3 · Product match" description="Only active products from your catalogue. Each recommendation must quote the prospect; a person accepts or rejects every one."
      aside={d.permissions.run_ai && !converted ? <CommonButton size="sm" variant={ins ? 'ghost' : 'primary'} leadingIcon={<Sparkles size={14} />} loading={running === 'match'} disabled={!!running} onClick={() => runAi('match')}>{ins ? 'Re-match' : 'Match products'}</CommonButton> : undefined}>
      <div className={styles.body}>
        {error && <AiNotice tone="error">{error}</AiNotice>}
        {!ins ? (!error && <span className={styles.muted}>Not matched yet. {d.products.length} active product(s) in the catalogue.</span>) : (
          <>
            {candidates.length === 0 && <AiNotice tone="info">The AI found no suitable product with supporting evidence. You can still add one manually below.</AiNotice>}
            {candidates.map((c) => (
              <div key={c.productId} className={styles.candidate}>
                <div className={styles.candidateHead}>
                  <span className={styles.candidateName}>{c.productName}</span>
                  {c.productCategory && <span className={styles.muted}>{c.productCategory}</span>}
                  <span className={`${styles.chip} ${styles[`chip_${c.confidence}`] || ''}`}>{c.confidence} confidence</span>
                  <span className={styles.muted}>relevance {c.relevance}/100</span>
                  {d.permissions.review && !converted && (
                    <span className={styles.toggle} style={{ marginLeft: 'auto' }}>
                      <button type="button" className={styles.accept} aria-pressed={decisions[c.productId] === 'accepted'} onClick={() => setDecisions({ ...decisions, [c.productId]: 'accepted' })}>Accept</button>
                      <button type="button" className={styles.reject} aria-pressed={decisions[c.productId] === 'rejected'} onClick={() => setDecisions({ ...decisions, [c.productId]: 'rejected' })}>Reject</button>
                    </span>
                  )}
                </div>
                <div className={styles.bar}><div className={styles.barFill} style={{ width: `${c.relevance}%` }} /></div>
                <div style={{ fontSize: 13 }}>{c.rationale}</div>
                {c.evidence.map((e, i) => <span key={i} className={styles.quote}>{e.source}: “{e.quote}”</span>)}
              </div>
            ))}
            {added.map((a, i) => (
              <div key={a.productId} className={styles.candidate}>
                <div className={styles.candidateHead}>
                  <span className={styles.candidateName}>{name(a.productId)}</span>
                  <span className={`${styles.chip} ${styles.chip_matched}`}>added by reviewer</span>
                  {d.permissions.review && !converted && <CommonButton size="sm" variant="ghost" onClick={() => setAdded(added.filter((_, j) => j !== i))} style={{ marginLeft: 'auto' }}>Remove</CommonButton>}
                </div>
                <span className={styles.quote}>reviewer: “{a.note}”</span>
              </div>
            ))}
            {d.permissions.review && !converted && (
              <>
                <div className={styles.actions}>
                  <Select value={addId} onValueChange={setAddId} aria-label="Add product" placeholder="Add a product the AI missed…" searchable>
                    <option value="">Add a product the AI missed…</option>
                    {d.products.filter((x) => !candidates.some((c) => c.productId === x.id) && !added.some((a) => a.productId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.category ? ` — ${x.category}` : ''}</option>)}
                  </Select>
                  <div className={styles.grow}><Input placeholder="Why it fits (required)" value={addNote} onChange={(e) => setAddNote(e.target.value)} /></div>
                  <CommonButton size="sm" variant="secondary" disabled={!addId || addNote.trim().length < 5} onClick={() => { setAdded([...added, { productId: addId, note: addNote.trim() }]); setAddId(''); setAddNote(''); }}>Add</CommonButton>
                </div>
                <div className={styles.actions}>
                  <CommonButton variant="primary" leadingIcon={<CheckCircle2 size={15} />} loading={busy} disabled={candidates.some((c) => !decisions[c.productId])} onClick={save}>Save review</CommonButton>
                  {candidates.some((c) => !decisions[c.productId]) && <span className={styles.muted}>Accept or reject every recommendation to save.</span>}
                </div>
              </>
            )}
            {ins.review && <span className={styles.muted}>Reviewed by {ins.reviewed_by_name || '—'} on {new Date(ins.reviewed_at!).toLocaleString()}.</span>}
            {!!(dropped?.droppedUnknownProduct || dropped?.droppedUngrounded) && (
              <span className={styles.muted}>Discarded: {dropped?.droppedUnknownProduct || 0} recommendation(s) not in your catalogue, {dropped?.droppedUngrounded || 0} without evidence from the prospect.</span>
            )}
            <Provenance i={ins} rate={d.usdToInrRate} />
          </>
        )}
      </div>
    </AiSection>
  );
}

function PitchSection({ d, reload }: { d: Detail; reload: () => Promise<void> }) {
  const promptText = usePrompt();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [genError, setGenError] = useState('');
  const [editId, setEditId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const perm = d.permissions;
  const converted = d.prospect.status === 'converted';
  const reviewed = !!d.insights.match?.review;

  const act = async (pitchId: string, action: string, extra: Record<string, string> = {}) => {
    setBusy(`${pitchId}:${action}`);
    try {
      const r = await call<{ emailed?: boolean; convertNote?: string; emailNote?: string }>(`/api/acquisition/pitches/${pitchId}`, { method: 'POST', body: JSON.stringify({ action, ...extra }) });
      if (r.emailed) toast.success('Approved and emailed to the client.');
      const notes = [r.convertNote, r.emailNote].filter((n) => n && !r.emailed);
      if (notes.length) toast.info(notes.join(' '));
      setEditId('');
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const create = async (mode: 'ai' | 'manual') => {
    setBusy(`new:${mode}`);
    setGenError('');
    try {
      await call(`/api/acquisition/prospects/${d.prospect.id}/pitches`, { method: 'POST', body: JSON.stringify(mode === 'ai' ? { mode } : { mode, subject: `Nanta Tech for ${d.prospect.company_name}`, body: 'Write the pitch here.' }) });
      await reload();
    } catch (e) {
      setGenError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const emailed = (x: Pitch) => d.activity.some((a) => a.action === 'Approved pitch emailed' && a.remarks.includes(x.id));
  const copy = async (x: Pitch) => {
    try {
      await navigator.clipboard.writeText(`${x.subject}\n\n${x.body}`);
      toast.success(emailed(x) ? 'Copied. MatrixIQ already emailed this one.' : 'Copied. Send it yourself from your own mailbox.');
    } catch {
      toast.error('Copy failed — select the text and copy it manually.');
    }
  };

  return (
    <AiSection icon={FileText} title="4 · Pitch and approval" description="Drafts are edited, submitted, and approved by a DIFFERENT person. Only an approved pitch can be copied for sending."
      aside={!converted && (perm.run_ai || perm.edit) ? (
        <div className={styles.actions}>
          {perm.run_ai && <CommonButton size="sm" variant="primary" leadingIcon={<Sparkles size={14} />} disabled={!reviewed || !!busy} loading={busy === 'new:ai'} onClick={() => create('ai')}>Generate pitch</CommonButton>}
          {perm.edit && <CommonButton size="sm" variant="ghost" disabled={!!busy} onClick={() => create('manual')}>Write manually</CommonButton>}
        </div>) : undefined}>
      <div className={styles.body}>
        {genError && <AiNotice tone="error">{genError}</AiNotice>}
        {!reviewed && <span className={styles.muted}>Review the product match first — a generated pitch may only mention accepted products.</span>}
        {d.pitches.length === 0 && <span className={styles.muted}>No pitches yet.</span>}
        {d.pitches.map((x) => {
          const mine = x.created_by_id === d.viewer.userId;
          return (
            <div key={x.id} className={styles.pitch}>
              <div className={styles.candidateHead}>
                <strong>v{x.version}</strong>
                <span className={`${styles.chip} ${styles[`chip_${x.status}`] || ''}`}>{x.status}</span>
                <span className={styles.muted}>{x.origin === 'ai' ? `AI draft${x.run_cost_usd != null ? ` · ${inrCost(x.run_cost_usd, d.usdToInrRate)}` : ''}` : 'written manually'} · by {x.created_by_name || '—'}</span>
                {x.decided_at && <span className={styles.muted}>· {x.status === 'rejected' ? 'rejected' : 'approved'} by {x.decided_by_name} {new Date(x.decided_at).toLocaleString()}</span>}
              </div>
              {editId === x.id ? (
                <>
                  <Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} aria-label="Subject" />
                  <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} aria-label="Pitch text" />
                  <div className={styles.actions}>
                    <CommonButton size="sm" variant="primary" loading={busy === `${x.id}:edit`} onClick={() => act(x.id, 'edit', { subject, body })}>Save draft</CommonButton>
                    <CommonButton size="sm" variant="ghost" onClick={() => setEditId('')}>Cancel</CommonButton>
                  </div>
                </>
              ) : (
                <div className={styles.pitchText}><strong>{x.subject}</strong>{'\n\n'}{x.body}</div>
              )}
              {x.decision_note && <span className={styles.muted}>Decision note: {x.decision_note}</span>}
              {editId !== x.id && ['draft', 'submitted'].includes(x.status) && (
                <div className={styles.actions}>
                  {x.status === 'draft' && perm.edit && <CommonButton size="sm" variant="ghost" leadingIcon={<Pencil size={14} />} onClick={() => { setEditId(x.id); setSubject(x.subject); setBody(x.body); }}>Edit</CommonButton>}
                  {x.status === 'draft' && perm.edit && <CommonButton size="sm" variant="secondary" loading={busy === `${x.id}:submit`} onClick={() => act(x.id, 'submit')}>Submit for approval</CommonButton>}
                  {x.status === 'submitted' && mine && <CommonButton size="sm" variant="ghost" loading={busy === `${x.id}:withdraw`} onClick={() => act(x.id, 'withdraw')}>Withdraw</CommonButton>}
                  {x.status === 'submitted' && perm.approve && !mine && (
                    <>
                      <CommonButton size="sm" variant="success" loading={busy === `${x.id}:approve`} onClick={() => act(x.id, 'approve', { note: '' })}>Approve</CommonButton>
                      <CommonButton size="sm" variant="destructive" loading={busy === `${x.id}:reject`} onClick={async () => { const note = await promptText({ title: 'Reject', message: 'Reason for rejection', confirmLabel: 'Reject' }); if (note) void act(x.id, 'reject', { note }); }}>Reject</CommonButton>
                    </>
                  )}
                  {x.status === 'submitted' && mine && <span className={styles.muted}>Waiting for another approver — authors cannot approve their own pitch.</span>}
                  {x.status === 'submitted' && !mine && !perm.approve && <span className={styles.muted}>Waiting for a manager to approve.</span>}
                </div>
              )}
              {x.status === 'approved' && (
                <div className={styles.actions}>
                  <CommonButton size="sm" variant="primary" leadingIcon={<ClipboardCopy size={14} />} onClick={() => copy(x)}>Copy approved pitch</CommonButton>
                  <span className={styles.muted}>{emailed(x) ? 'MatrixIQ already emailed this to the client.' : 'Not emailed by MatrixIQ. Send it yourself.'}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </AiSection>
  );
}

function EditModal({ d, onClose, onSaved }: { d: Detail; onClose: () => void; onSaved: () => void }) {
  const p = d.prospect;
  const [form, setForm] = useState({ companyName: p.company_name, website: p.website, industry: p.industry, city: p.city, country: p.country, companySize: p.company_size, notes: p.notes });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      await call(`/api/acquisition/prospects/${p.id}`, { method: 'PATCH', body: JSON.stringify(form) });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Edit prospect" ariaLabel="Edit prospect" onClose={onClose} size="wide"
      footer={<><CommonButton variant="ghost" onClick={onClose}>Cancel</CommonButton><CommonButton variant="primary" loading={busy} onClick={save}>Save</CommonButton></>}>
      <ProspectFields form={form} setForm={setForm} />
      <p className={styles.muted}>Editing does not re-run AI. Re-run research, score and match afterwards if the facts changed.</p>
      {err && <div className={styles.error}>{err}</div>}
    </Modal>
  );
}

function ConvertModal({ id, saved, fromClient, onClose, onDone }: { id: string; saved: SavedContact[]; fromClient: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({ contactName: saved[0]?.name ?? '', mobile: saved[0]?.phone ?? '', email: saved[0]?.email ?? '', designation: saved[0]?.designation ?? '' }));
  // Existing client: contacts already on its projects, fetched only on request
  // to pre-fill this form. Nothing typed or picked here is saved on the prospect.
  const [contacts, setContacts] = useState<{ name: string; mobile: string; email: string }[] | null>(null);
  const loadContacts = async () => {
    try {
      const r = await call<{ contacts: { name: string; mobile: string; email: string }[] }>(`/api/acquisition/prospects/${id}/client-contacts`);
      setContacts(r.contacts);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await call<{ merged: boolean }>(`/api/acquisition/prospects/${id}/convert`, { method: 'POST', body: JSON.stringify(f) });
      toast.success(r.merged ? 'Merged into an existing CRM lead (no duplicate created).' : 'New CRM lead created.');
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Convert to CRM lead" ariaLabel="Convert to CRM lead" onClose={onClose}
      footer={<><CommonButton variant="ghost" onClick={onClose}>Cancel</CommonButton><CommonButton variant="primary" loading={busy} onClick={save}>Create / merge lead</CommonButton></>}>
      <div className={styles.body} style={{ padding: 0 }}>
        <span className={styles.muted}>The contact person goes straight into the CRM lead (Lead Capture), like any captured lead. An existing lead with the same mobile or email is merged, not duplicated.</span>
        {saved.length > 1 && (
          <Select value="" onValueChange={(v) => { const c = saved.find((x) => x.id === v); if (c) setF({ contactName: c.name, mobile: c.phone, email: c.email, designation: c.designation }); }} aria-label="Saved contact" placeholder="Use another saved contact…">
            <option value="">Use another saved contact…</option>
            {saved.map((c) => <option key={c.id} value={c.id}>{c.name}{c.designation ? ` · ${c.designation}` : ''}</option>)}
          </Select>
        )}
        {fromClient && (contacts === null ? (
          <CommonButton variant="ghost" size="sm" leadingIcon={<Users size={14} />} onClick={loadContacts}>Use a contact from Client Master</CommonButton>
        ) : contacts.length ? (
          <Select value="" onValueChange={(v) => { const c = contacts[Number(v)]; if (c) setF({ contactName: c.name, mobile: c.mobile, email: c.email, designation: '' }); }} aria-label="Client Master contact" placeholder="Pick a recorded contact…">
            <option value="">Pick a recorded contact…</option>
            {contacts.map((c, i) => <option key={i} value={String(i)}>{c.name}{c.mobile ? ` · ${c.mobile}` : ''}{c.email ? ` · ${c.email}` : ''}</option>)}
          </Select>
        ) : <span className={styles.muted}>No contacts recorded for this client.</span>)}
        <label><span className={styles.label}>Contact person *</span><Input value={f.contactName} onChange={set('contactName')} /></label>
        <div className={styles.grid2}>
          <label><span className={styles.label}>Mobile</span><Input value={f.mobile} onChange={set('mobile')} /></label>
          <label><span className={styles.label}>Email</span><Input value={f.email} onChange={set('email')} /></label>
        </div>
        <label><span className={styles.label}>Designation</span><Input value={f.designation} onChange={set('designation')} /></label>
        {err && <div className={styles.error}>{err}</div>}
      </div>
    </Modal>
  );
}
