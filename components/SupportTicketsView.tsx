'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useRouter } from 'next/navigation';
import { LifeBuoy } from 'lucide-react';
import { SUPPORT_STATUS_LABEL, SupportTicketStatus } from '@/lib/supportTicketWorkflow';
import AppShell from './AppShell';
import StatTile from './ui/StatTile';
import { SkeletonTable } from './ui/Skeleton';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import FilterBar from './ui/FilterBar';
import SegmentedToggle from './ui/SegmentedToggle';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { RefreshButton } from './ui/ListControls';
import st from './supportTickets.module.css';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';

interface SlaAssessment {
  responseState: string;
  resolutionState: string;
  minutesRemaining: number | null;
  breached: boolean;
}

interface Ticket {
  id: string;
  ticket_number: string;
  title: string;
  priority: string;
  status: SupportTicketStatus;
  partner_name: string;
  assignee_name: string;
  customer_name: string;
  product: string;
  created_at: string;
  reopened_count: number;
  sla: SlaAssessment | null;
}

const QUEUES = [
  { key: 'open', label: 'All open' },
  { key: 'unassigned', label: 'Unassigned' },
  { key: 'mine', label: 'Assigned to me' },
  { key: 'awaiting_partner', label: 'Awaiting partner' },
  { key: 'escalated', label: 'Escalated' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'closed', label: 'Closed' }
];

const PRIORITY_LABEL: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

function slaText(sla: SlaAssessment | null): string {
  if (!sla) return '—';
  if (sla.breached) return 'Breached';
  if (sla.minutesRemaining === null) return 'Met';
  if (sla.minutesRemaining < 0) return 'Breached';
  const h = Math.floor(sla.minutesRemaining / 60);
  const m = sla.minutesRemaining % 60;
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

interface SupportTicketsViewProps {
  // Computed server-side (app/support/page.tsx) from the SAME
  // canWorkSupportQueue() the API itself enforces — purely a courtesy to
  // skip a fetch that's guaranteed to 403 (OPSQA-DEF-005). The API's own
  // check is unchanged and still authoritative: if this prop and the API
  // ever disagree, the API's 403 still wins and still shows the refusal
  // message below, exactly as before.
  canWorkQueue: boolean;
}

export default function SupportTicketsView({ canWorkQueue }: SupportTicketsViewProps) {
  const router = useRouter();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [queue, setQueue] = usePersistentFilter('support.tickets.queue', 'open');
  const [status, setStatus] = useState(canWorkQueue ? 'Loading...' : 'You do not have access to the support queue.');
  const [search, setSearch] = usePersistentFilter('support.tickets.search', '');
  const [priorityFilter, setPriorityFilter] = usePersistentFilter<string[]>('support.tickets.priority', []);
  // Tile quick-filters, applied on top of the queue.
  const [quick, setQuick] = usePersistentFilter<'' | 'breached' | 'dueSoon' | 'unassigned' | 'high'>('support.tickets.quick', '');

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/support/tickets?queue=${encodeURIComponent(queue)}`);
      if (!response.ok) {
        setStatus(response.status === 403 ? 'You do not have access to the support queue.' : 'Could not load tickets.');
        setTickets([]);
        return;
      }
      const data: { tickets: Ticket[] } = await response.json();
      setTickets(data.tickets);
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, [queue]);

  useEffect(() => {
    if (!canWorkQueue) return;
    load();
  }, [load, canWorkQueue]);

  const isDueSoon = (t: Ticket) => !t.sla?.breached && (t.sla?.resolutionState === 'due_soon' || t.sla?.responseState === 'due_soon');
  const isHigh = (t: Ticket) => t.priority === 'high' || t.priority === 'critical';

  const counts = useMemo(
    () => ({
      total: tickets.length,
      breached: tickets.filter((t) => t.sla?.breached).length,
      dueSoon: tickets.filter(isDueSoon).length,
      unassigned: tickets.filter((t) => !t.assignee_name).length,
      high: tickets.filter(isHigh).length
    }),
    [tickets]
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return tickets
      .filter((t) => (quick === 'breached' ? t.sla?.breached : quick === 'dueSoon' ? isDueSoon(t) : quick === 'unassigned' ? !t.assignee_name : quick === 'high' ? isHigh(t) : true))
      .filter((t) => !priorityFilter.length || priorityFilter.includes(t.priority))
      .filter(
        (t) =>
          !needle ||
          [t.ticket_number, t.title, t.partner_name, t.customer_name, t.product, t.assignee_name].some((v) => (v || '').toLowerCase().includes(needle))
      );
  }, [tickets, search, priorityFilter, quick]);

  const pager = usePagination(visible, 25);
  const firstLoad = status === 'Loading...';
  const blocked = !canWorkQueue || status.startsWith('You do not') || status.startsWith('Could not');
  const pickQuick = (next: typeof quick) => setQuick((cur) => (cur === next ? '' : next));

  const columns: TableColumn<Ticket>[] = [
    {
      key: 'ticket',
      header: 'Ticket',
      headerClassName: st.cTicket,
      render: (t) => (
        <div className={st.twoLine}>
          <span className={st.ticketNo}>
            {t.ticket_number}
            {t.reopened_count > 0 && <span className={st.reopened}>Reopened {t.reopened_count}×</span>}
          </span>
          <span className={st.title} title={t.title}>{t.title}</span>
        </div>
      )
    },
    {
      key: 'raisedBy',
      header: 'Raised by',
      headerClassName: st.cRaised,
      render: (t) => (
        <div className={st.twoLine}>
          <span className={st.clip}>{t.partner_name || <span className={st.muted}>Internal</span>}</span>
          {t.customer_name && <span className={st.sub}>{t.customer_name}</span>}
        </div>
      )
    },
    { key: 'product', header: 'Product', headerClassName: st.cProduct, cellClassName: st.clip, render: (t) => t.product || <span className={st.muted}>—</span> },
    {
      key: 'priority',
      header: 'Priority',
      headerClassName: st.cPriority,
      render: (t) => <span className={`${st.pill} ${st[`pr_${t.priority}`] || ''}`}>{PRIORITY_LABEL[t.priority] ?? t.priority}</span>
    },
    {
      key: 'status',
      header: 'Status',
      headerClassName: st.cStatus,
      render: (t) => <span className={`${st.pill} ${st.pillStatus}`}>{SUPPORT_STATUS_LABEL[t.status] ?? t.status}</span>
    },
    { key: 'assignee', header: 'Assignee', headerClassName: st.cAssignee, cellClassName: st.clip, render: (t) => t.assignee_name || <span className={st.unassigned}>Unassigned</span> },
    {
      key: 'sla',
      header: 'SLA',
      headerClassName: st.cSla,
      render: (t) => {
        const tone = t.sla?.breached ? st.slaBad : isDueSoon(t) ? st.slaWarn : t.sla ? st.slaOk : st.muted;
        return <span className={`${st.pill} ${tone}`}>{slaText(t.sla)}</span>;
      }
    }
  ];

  return (
    <AppShell fillPage={!blocked} title="Technical Support" subtitle="Operations › after-sales support tickets">
      {blocked && !firstLoad ? (
        <ErrorState message={status || 'You do not have access to the support queue.'} onRetry={canWorkQueue ? load : undefined} />
      ) : (
        <>
          <div className={st.tabRow}>
            <SegmentedToggle<string>
              value={queue}
              onChange={(v) => { setQueue(v); setQuick(''); }}
              options={QUEUES.map((q) => ({ value: q.key, label: q.label }))}
            />
          </div>

          <div className={st.statRow}>
            <StatTile label="In this queue" value={firstLoad ? '…' : counts.total} onClick={() => setQuick('')} active={!quick} />
            <StatTile label="SLA breached" value={firstLoad ? '…' : counts.breached} tone={counts.breached ? 'danger' : 'default'} onClick={() => pickQuick('breached')} active={quick === 'breached'} />
            <StatTile label="Due soon" value={firstLoad ? '…' : counts.dueSoon} tone={counts.dueSoon ? 'warning' : 'default'} onClick={() => pickQuick('dueSoon')} active={quick === 'dueSoon'} />
            <StatTile label="Unassigned" value={firstLoad ? '…' : counts.unassigned} tone={counts.unassigned ? 'info' : 'default'} onClick={() => pickQuick('unassigned')} active={quick === 'unassigned'} />
            <StatTile label="High / critical" value={firstLoad ? '…' : counts.high} tone={counts.high ? 'brand' : 'default'} onClick={() => pickQuick('high')} active={quick === 'high'} />
          </div>

          <FilterBar>
            <SearchInput placeholder="Search ticket, partner, customer, product or assignee..." value={search} onChange={(v) => setSearch(v)} />
            <Dropdown
              multiselect
              value={priorityFilter}
              onChange={setPriorityFilter}
              placeholder="All priorities"
              label="Priority"
              options={Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label }))}
            />
            <RefreshButton onRefresh={load} loading={firstLoad} label="Refresh tickets" pushRight />
          </FilterBar>

          {firstLoad ? (
            <SkeletonTable rows={6} columns={7} />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(t) => t.id}
                onRowClick={(t) => router.push(`/support/${t.id}`)}
                rowClassName={(t) => (t.sla?.breached ? st.rowBreached : isDueSoon(t) ? st.rowDueSoon : undefined)}
                tableClassName={st.fitTable}
                empty={
                  <EmptyState
                    icon={LifeBuoy}
                    title={tickets.length === 0 ? 'Nothing in this queue' : 'No tickets match'}
                    message={tickets.length === 0 ? 'Pick another queue above.' : 'Try another tile, priority or search.'}
                  />
                }
              />
              <TablePager {...pager.props} noun="tickets" />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
