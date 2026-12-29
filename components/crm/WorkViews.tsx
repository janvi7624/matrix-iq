'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { CalendarCheck, CheckSquare, Handshake, Plus, Square } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import SearchInput from '@/components/ui/SearchInput';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import StatCard from '@/components/ui/StatCard';
import EmptyState from '@/components/ui/EmptyState';
import RowActions from '@/components/ui/RowActions';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ACTIVITY_TYPE_LABEL,
  PRIORITY_LABEL,
  RELATED_LABEL,
  addDays,
  expectedRevenue,
  formatDay,
  formatTime,
  isActivityOverdue,
  money,
  stageOf,
  todayIso,
  type Activity,
  type ActivityType,
  type CrmData,
  type Deal
} from './data';
import { crm } from './store';
import { ActivityForm, DealForm } from './forms';
import { Avatar, CrmShell, DataTable, Owner, PageHead, Pill, type Column } from './ui';
import { ActivityTypeIcon, relatedRecord, useCrmDelete } from './shared';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

// ---------------------------------------------------------------- activities

type When = '' | 'overdue' | 'today' | 'week' | 'upcoming' | 'completed';

export function ActivitiesView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Activities">{(data) => <ActivitiesBody data={data} />}</CrmShell>;
}

function ActivitiesBody({ data }: { data: CrmData }) {
  const toast = useToast();
  const remove = useCrmDelete();
  const [type, setType] = useState<ActivityType | 'all'>('all');
  const [when, setWhen] = useState<When>('');
  const [owner, setOwner] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Activity | ActivityType | null>(null);
  const today = todayIso();
  const weekEnd = addDays(today, 7);
  const st = data.settings;

  const matchWhen = (a: Activity, w: When) => {
    switch (w) {
      case 'overdue':
        return isActivityOverdue(a, today);
      case 'today':
        return a.status === 'open' && a.dueDate === today;
      case 'week':
        return a.status === 'open' && a.dueDate >= today && a.dueDate <= weekEnd;
      case 'upcoming':
        return a.status === 'open' && a.dueDate > today;
      case 'completed':
        return a.status === 'completed';
      default:
        return true;
    }
  };

  const rows = data.activities.filter((a) => {
    if (type !== 'all' && a.type !== type) return false;
    if (owner && a.ownerId !== owner) return false;
    if (!matchWhen(a, when)) return false;
    const t = q.trim().toLowerCase();
    return !t || a.subject.toLowerCase().includes(t) || (relatedRecord(data, a.related)?.label.toLowerCase().includes(t) ?? false);
  });
  const count = (w: When) => data.activities.filter((a) => (type === 'all' || a.type === type) && matchWhen(a, w)).length;

  const columns: Column<Activity>[] = [
    {
      key: 'done',
      header: '',
      render: (a) => (
        <button
          type="button"
          className={s.iconBtn}
          onClick={(e) => {
            e.stopPropagation();
            crm.toggleActivity(a.id);
            toast.success(a.status === 'completed' ? 'Reopened' : 'Marked complete');
          }}
          aria-label={a.status === 'completed' ? `Reopen ${a.subject}` : `Mark ${a.subject} complete`}
        >
          {a.status === 'completed' ? <CheckSquare size={16} color="#16a34a" /> : <Square size={16} />}
        </button>
      ),
      className: s.checkCell
    },
    {
      key: 'subject',
      header: 'Subject',
      sort: (a) => a.subject.toLowerCase(),
      render: (a) => (
        <span className={s.person}>
          <ActivityTypeIcon type={a.type} />
          <span style={{ minWidth: 0 }}>
            <div className={`${s.rowTitle} ${a.status === 'completed' ? s.done : ''}`}>{a.subject}</div>
            <div className={s.rowSub}>{ACTIVITY_TYPE_LABEL[a.type]}{a.location ? ` · ${a.location}` : ''}</div>
          </span>
        </span>
      )
    },
    {
      key: 'due',
      header: 'Due',
      sort: (a) => `${a.dueDate} ${a.dueTime}`,
      render: (a) => (
        <span className={`${s.num} ${isActivityOverdue(a, today) ? s.overdue : s.small}`}>
          {a.dueDate === today ? 'Today' : formatDay(a.dueDate)}
          {a.dueTime ? `, ${formatTime(a.dueTime)}` : ''}
        </span>
      )
    },
    {
      key: 'related',
      header: 'Related to',
      render: (a) => {
        const r = relatedRecord(data, a.related);
        return r ? (
          <span className={s.small}>
            {RELATED_LABEL[r.type]}:{' '}
            <Link href={r.href} className={s.link} onClick={(e) => e.stopPropagation()}>{r.label}</Link>
          </span>
        ) : (
          <span className={s.muted}>—</span>
        );
      }
    },
    { key: 'priority', header: 'Priority', sort: (a) => ({ high: 3, normal: 2, low: 1 })[a.priority], render: (a) => <Pill tone={a.priority === 'high' ? 'danger' : a.priority === 'low' ? 'neutral' : 'info'}>{PRIORITY_LABEL[a.priority]}</Pill> },
    { key: 'owner', header: 'Assigned to', render: (a) => <Owner users={st.users} id={a.ownerId} /> }
  ];

  return (
    <>
      <PageHead title="Activities" sub="Tasks, calls and meetings across every record">
        <CommonButton variant="secondary" onClick={() => setEditing('call')}>Log a call</CommonButton>
        <CommonButton variant="secondary" onClick={() => setEditing('meeting')}>Schedule meeting</CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setEditing('task')}>New task</CommonButton>
      </PageHead>
      <div className={s.stats}>
        <StatCard label="Overdue" value={count('overdue')} tone="danger" selected={when === 'overdue'} onClick={() => setWhen(when === 'overdue' ? '' : 'overdue')} actionLabel="Show overdue activities" />
        <StatCard label="Due today" value={count('today')} tone="warning" selected={when === 'today'} onClick={() => setWhen(when === 'today' ? '' : 'today')} actionLabel="Show activities due today" />
        <StatCard label="Next 7 days" value={count('week')} tone="info" selected={when === 'week'} onClick={() => setWhen(when === 'week' ? '' : 'week')} actionLabel="Show activities due this week" />
        <StatCard label="Completed" value={count('completed')} tone="success" selected={when === 'completed'} onClick={() => setWhen(when === 'completed' ? '' : 'completed')} actionLabel="Show completed activities" />
      </div>
      <div className={s.toolbar}>
        <SegmentedToggle value={type} onChange={setType} options={[{ value: 'all', label: 'All' }, { value: 'task', label: 'Tasks' }, { value: 'call', label: 'Calls' }, { value: 'meeting', label: 'Meetings' }]} />
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search subject or related record" size="sm" /></div>
        <Dropdown<When>
          value={when}
          onChange={setWhen}
          options={[
            { value: 'overdue', label: 'Overdue' },
            { value: 'today', label: 'Due today' },
            { value: 'week', label: 'Next 7 days' },
            { value: 'upcoming', label: 'All upcoming' },
            { value: 'completed', label: 'Completed' }
          ]}
          placeholder="Any time"
          size="sm"
          ariaLabel="When"
        />
        <Dropdown<string> value={owner} onChange={setOwner} options={st.users.map((u) => ({ value: u.id, label: u.name }))} placeholder="Everyone" size="sm" ariaLabel="Assigned to" />
      </div>
      {rows.length ? (
        <DataTable
          rows={rows}
          columns={columns}
          noun="activities"
          defaultSort={{ key: 'due', dir: 'asc' }}
          onOpen={(a) => setEditing(a)}
          onBulkDelete={(ids) => void remove('activities', ids, 'activity')}
          actions={(a) => [
            { key: 'edit', label: 'Edit', onClick: () => setEditing(a) },
            { key: 'toggle', label: a.status === 'completed' ? 'Reopen' : 'Mark complete', onClick: () => crm.toggleActivity(a.id) },
            { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('activities', [a.id], 'activity') }
          ]}
        />
      ) : (
        <EmptyState
          icon={CalendarCheck}
          title={data.activities.length ? 'No activities match' : 'No activities yet'}
          message={data.activities.length ? 'Try another filter.' : 'Create a task, log a call or schedule a meeting.'}
          action={data.activities.length ? <CommonButton variant="secondary" onClick={() => { setType('all'); setWhen(''); setOwner(''); setQ(''); }}>Clear filters</CommonButton> : <CommonButton variant="primary" onClick={() => setEditing('task')}>New task</CommonButton>}
        />
      )}
      {editing ? (
        <ActivityForm
          data={data}
          activity={typeof editing === 'string' ? null : editing}
          defaults={typeof editing === 'string' ? { type: editing } : undefined}
          onClose={() => setEditing(null)}
          onSaved={(_, m) => { setEditing(null); toast.success(m); }}
        />
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- pipeline (kanban)

export function PipelineView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Sales Pipeline">{(data) => <PipelineBody data={data} />}</CrmShell>;
}

const STAGE_ACCENT = ['#94a3b8', '#60a5fa', '#257de0', '#7048e8', '#0f9d76', '#e67700', '#c2255c', '#1098ad'];

function PipelineBody({ data }: { data: CrmData }) {
  const router = useRouter();
  const toast = useToast();
  const st = data.settings;
  const [owner, setOwner] = useState('');
  const [q, setQ] = useState('');
  const [showClosed, setShowClosed] = useState<'open' | 'all'>('open');
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const today = todayIso();
  const monthStart = today.slice(0, 8) + '01';

  const stages = st.dealStages.filter((x) => showClosed === 'all' || x.kind === 'open');
  const deals = data.deals.filter((d) => (!owner || d.ownerId === owner) && (!q.trim() || `${d.name} ${data.accounts.find((a) => a.id === d.accountId)?.name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const byStage = (name: string) => deals.filter((d) => d.stage === name).sort((a, b) => a.closingDate.localeCompare(b.closingDate));
  const openDeals = deals.filter((d) => stageOf(st, d.stage).kind === 'open');
  const wonThisMonth = deals.filter((d) => stageOf(st, d.stage).kind === 'won' && (d.closedAt ?? '') >= monthStart);

  const move = (dealId: string, stage: string) => {
    const deal = data.deals.find((d) => d.id === dealId);
    if (!deal || deal.stage === stage) return;
    crm.setDealStage(dealId, stage);
    const k = stageOf(st, stage).kind;
    toast.success(k === 'won' ? `${deal.name} won 🎉` : k === 'lost' ? `${deal.name} marked lost` : `${deal.name} → ${stage}`);
  };

  return (
    <>
      <PageHead title="Sales Pipeline" sub="Drag a deal to another stage. Probability and expected revenue follow the stage.">
        <CommonButton variant="secondary" href="/crm/deals">List view</CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setAdding(st.dealStages.find((x) => x.kind === 'open')?.name ?? '')}>Create deal</CommonButton>
      </PageHead>
      <div className={s.stats}>
        <StatCard label="Open deals" value={openDeals.length} icon={<Handshake size={16} />} tone="info" />
        <StatCard label="Pipeline value" value={money(openDeals.reduce((n, d) => n + d.amount, 0), st.currencySymbol, true)} tone="brand" />
        <StatCard label="Expected revenue" value={money(openDeals.reduce((n, d) => n + expectedRevenue(d), 0), st.currencySymbol, true)} sub="Amount × probability" tone="accent" />
        <StatCard label="Won this month" value={money(wonThisMonth.reduce((n, d) => n + d.amount, 0), st.currencySymbol, true)} sub={`${wonThisMonth.length} deal${wonThisMonth.length === 1 ? '' : 's'}`} tone="success" />
      </div>
      <div className={s.toolbar}>
        <SegmentedToggle value={showClosed} onChange={setShowClosed} options={[{ value: 'open', label: 'Open stages' }, { value: 'all', label: 'Include won / lost' }]} />
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search deal or account" size="sm" /></div>
        <Dropdown<string> value={owner} onChange={setOwner} options={st.users.map((u) => ({ value: u.id, label: u.name }))} placeholder="All owners" size="sm" ariaLabel="Owner" />
      </div>
      {stages.length ? (
        <div className={s.board}>
          {stages.map((stage, i) => {
            const list = byStage(stage.name);
            const total = list.reduce((n, d) => n + d.amount, 0);
            const accent = stage.kind === 'won' ? '#16a34a' : stage.kind === 'lost' ? '#dc2626' : STAGE_ACCENT[i % STAGE_ACCENT.length];
            return (
              <section
                key={stage.name}
                className={`${s.column} ${over === stage.name ? s.columnOver : ''}`}
                aria-label={`${stage.name}: ${list.length} deals`}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (over !== stage.name) setOver(stage.name);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/plain') || dragId;
                  if (id) move(id, stage.name);
                  setDragId(null);
                  setOver(null);
                }}
              >
                <header className={s.columnHead} style={{ ['--accent' as string]: accent }}>
                  <div className={s.columnTitle}>
                    <span>{stage.name}</span>
                    <span className={s.muted}>{list.length}</span>
                  </div>
                  <div className={s.muted}>
                    <strong className={s.num} style={{ color: 'var(--mx-slate-800)' }}>{money(total, st.currencySymbol, true)}</strong>
                    {' · '}
                    {stage.probability}% · {money(list.reduce((n, d) => n + expectedRevenue(d), 0), st.currencySymbol, true)} expected
                  </div>
                </header>
                <div className={s.columnBody}>
                  {list.map((d) => (
                    <DealCard
                      key={d.id}
                      data={data}
                      deal={d}
                      late={stage.kind === 'open' && d.closingDate < today}
                      dragging={dragId === d.id}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', d.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDragId(d.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOver(null);
                      }}
                      onOpen={() => router.push(`/crm/deals/${d.id}`)}
                      onMove={(name) => move(d.id, name)}
                    />
                  ))}
                  {!list.length ? <p className={s.muted} style={{ textAlign: 'center', padding: '18px 0' }}>Drop deals here</p> : null}
                  {stage.kind === 'open' ? (
                    <button type="button" className={s.linkBtn} style={{ alignSelf: 'flex-start' }} onClick={() => setAdding(stage.name)}>
                      <Plus size={12} aria-hidden /> Add deal
                    </button>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <EmptyState title="No deal stages" message="Add stages in CRM - Settings." action={<CommonButton href="/crm/settings">Open settings</CommonButton>} />
      )}
      {adding !== null ? <DealForm data={data} defaults={{ stage: adding || undefined }} onClose={() => setAdding(null)} onSaved={(_, m) => { setAdding(null); toast.success(m); }} /> : null}
    </>
  );
}

function DealCard({
  data,
  deal,
  late,
  dragging,
  onDragStart,
  onDragEnd,
  onOpen,
  onMove
}: {
  data: CrmData;
  deal: Deal;
  late: boolean;
  dragging: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onOpen: () => void;
  onMove: (stage: string) => void;
}) {
  const st = data.settings;
  const account = data.accounts.find((a) => a.id === deal.accountId);
  const owner = st.users.find((u) => u.id === deal.ownerId);
  return (
    <article
      className={`${s.dealCard} ${dragging ? s.dragging : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
      }}
      tabIndex={0}
      aria-label={`${deal.name}, ${money(deal.amount, st.currencySymbol)}`}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <div className={s.rowTitle} style={{ fontSize: 13 }}>{deal.name}</div>
          <div className={s.rowSub}>{account?.name ?? 'No account'}</div>
        </div>
        <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <RowActions
            label={`Move ${deal.name}`}
            maxInline={0}
            size="sm"
            actions={[
              { key: 'open', label: 'Open deal', onClick: onOpen },
              ...st.dealStages.filter((x) => x.name !== deal.stage).map((x) => ({ key: `mv-${x.name}`, label: `Move to ${x.name}`, onClick: () => onMove(x.name), destructive: x.kind === 'lost' }))
            ]}
          />
        </span>
      </div>
      <div className={`${s.strong} ${s.num}`}>{money(deal.amount, st.currencySymbol)}</div>
      <div className={s.dealCardFoot}>
        <span className={late ? s.overdue : undefined}>{late ? 'Overdue · ' : ''}{formatDay(deal.closingDate)}</span>
        {owner ? <span title={owner.name}><Avatar name={owner.name} size={20} /></span> : null}
      </div>
    </article>
  );
}
