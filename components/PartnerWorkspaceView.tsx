'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import CommonButton from './ui/CommonButton';
import { SkeletonTable } from './ui/Skeleton';
import { CheckCircle2, Clock, Handshake, Plus } from 'lucide-react';
import { PartnerRecord } from '@/lib/types';
import { PARTNER_DOCUMENT_KINDS } from '@/lib/partnerOnboarding';
import { usePersistentFilter } from '@/lib/persistentFilter';
import AppShell from './AppShell';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { RefreshButton } from './ui/ListControls';
import styles from './partnerWorkspace.module.css';

// "My partners" — the Partner module's home.
//
// One screen per person's own book of partners, outside /admin. What it
// leads with is deliberate: the partners waiting on THIS person to approve a
// document come first, because that is the only thing here that blocks
// somebody else from working.

interface OnboardingSummary {
  allApproved: boolean;
  approvedCount: number;
  awaitingReview: number;
  rejected: number;
  missing: number;
}

interface WorkspacePartner extends PartnerRecord {
  onboarding: OnboardingSummary;
}

const TOTAL_DOCUMENTS = PARTNER_DOCUMENT_KINDS.length;

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

/**
 * What this partner's onboarding row says.
 *
 * `onboardedAt` is the source of truth for "are they through onboarding",
 * not the document counts — exactly as the gate itself is
 * (partnerOnboardingComplete). Deriving this from documents alone was wrong
 * for every partner that predates the feature: both existing partners were
 * grandfathered with no documents on file, so they read as "0 of 3
 * approved" while having full portal access.
 *
 * They are still flagged, because a partner with access and no agreement on
 * file is worth knowing about — just not as though they were blocked.
 */
function onboardingLabel(
  o: OnboardingSummary,
  onboardedAt: string
): { text: string; tone: 'ok' | 'wait' | 'todo' } {
  if (onboardedAt) {
    const noDocuments = o.approvedCount === 0 && o.awaitingReview === 0 && o.rejected === 0;
    return noDocuments
      ? { text: 'Active — no documents on file', tone: 'ok' }
      : { text: 'Fully onboarded', tone: 'ok' };
  }
  if (o.awaitingReview > 0) {
    return {
      text: `${o.awaitingReview} document${o.awaitingReview === 1 ? '' : 's'} awaiting your review`,
      tone: 'wait'
    };
  }
  if (o.rejected > 0) {
    return { text: `${o.rejected} sent back — waiting on the partner`, tone: 'todo' };
  }
  // Says who it is waiting on, rather than a bare count that reads like a
  // score. Nothing uploaded at all is the common state for a new partner.
  if (o.missing === TOTAL_DOCUMENTS) {
    return { text: 'Not started — waiting on the partner', tone: 'todo' };
  }
  return {
    text: `${TOTAL_DOCUMENTS - o.missing} of ${TOTAL_DOCUMENTS} uploaded — waiting on the partner`,
    tone: 'todo'
  };
}

export default function PartnerWorkspaceView() {
  const router = useRouter();
  const [partners, setPartners] = useState<WorkspacePartner[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [seesAll, setSeesAll] = useState(false);
  const [status, setStatus] = useState('Loading…');
  const [search, setSearch] = usePersistentFilter('partners.workspace.search', '');
  const [view, setView] = usePersistentFilter<'all' | 'needsMe' | 'onboarding' | 'done'>('partners.workspace.view', 'all');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/partners');
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setStatus(body?.error || 'Could not load your partners.');
        return;
      }
      const body = await res.json();
      setPartners(body.partners || []);
      setCanCreate(!!body.canCreate);
      setSeesAll(!!body.seesAll);
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // The partners this person is actually holding up.
  const needsMe = partners.filter((p) => p.onboarding.awaitingReview > 0);
  const onboarded = partners.filter((p) => !!p.onboarded_at);
  const inOnboarding = partners.filter((p) => !p.onboarded_at);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...partners]
      .filter((p) => (view === 'needsMe' ? p.onboarding.awaitingReview > 0 : view === 'onboarding' ? !p.onboarded_at : view === 'done' ? !!p.onboarded_at : true))
      .filter((p) => !q || `${p.company_name} ${p.partner_code} ${p.relationship_manager_name || ''} ${p.created_by_name || ''}`.toLowerCase().includes(q))
      // Waiting-on-you first — the list doubles as the to-do.
      .sort((a, b) => b.onboarding.awaitingReview - a.onboarding.awaitingReview);
  }, [partners, search, view]);

  const pager = usePagination(shown, 25);
  const pick = (next: typeof view) => setView((cur) => (cur === next ? 'all' : next));

  const columns: TableColumn<WorkspacePartner>[] = [
    {
      key: 'partner',
      header: 'Partner',
      headerClassName: styles.cPartner,
      render: (p) => (
        <div className={styles.person}>
          <span className={styles.avatar} aria-hidden="true">{initials(p.company_name)}</span>
          <span className={styles.twoLine}>
            <span className={styles.lineMain}>{p.company_name}</span>
            <span className={styles.lineSub}>{p.partner_code}</span>
          </span>
        </div>
      )
    },
    {
      key: 'status',
      header: 'Status',
      headerClassName: styles.cStatus,
      render: (p) => <span className={`${styles.statusPill} ${styles[`st_${p.status}`] || ''}`}>{p.status}</span>
    },
    {
      key: 'onboarding',
      header: 'Onboarding',
      headerClassName: styles.cOnboarding,
      render: (p) => {
        const label = onboardingLabel(p.onboarding, p.onboarded_at);
        return (
          <span className={`${styles.onboardingPill} ${styles[label.tone]}`} title={label.text}>
            {label.tone === 'ok' ? <CheckCircle2 size={13} /> : <Clock size={13} />} {label.text}
          </span>
        );
      }
    },
    {
      key: 'rm',
      header: 'Relationship manager',
      headerClassName: styles.cRm,
      cellClassName: styles.clip,
      render: (p) => p.relationship_manager_name || p.created_by_name || <span className={styles.muted}>—</span>
    },
    {
      key: 'open',
      header: '',
      headerClassName: styles.cOpen,
      render: (p) => (
        <CommonButton variant="link" size="sm" href={`/partners/${p.id}`} onClick={(e) => e.stopPropagation()}>
          Open
        </CommonButton>
      )
    }
  ];

  const loading = status === 'Loading…';

  return (
    <AppShell
      fillPage
      title="Partner"
      subtitle={seesAll ? 'Every partner account, and what each one is waiting on.' : 'Your partners, and what each one is waiting on.'}
    >
      <div className={styles.statRow}>
        <StatTile label="Partners" value={loading ? '…' : partners.length} onClick={() => setView('all')} active={view === 'all'} />
        <StatTile label="Waiting on you" value={loading ? '…' : needsMe.length} tone={needsMe.length ? 'danger' : 'default'} onClick={() => pick('needsMe')} active={view === 'needsMe'} />
        <StatTile label="Onboarding in progress" value={loading ? '…' : inOnboarding.length} tone={inOnboarding.length ? 'warning' : 'default'} onClick={() => pick('onboarding')} active={view === 'onboarding'} />
        <StatTile label="Fully onboarded" value={loading ? '…' : onboarded.length} tone="success" onClick={() => pick('done')} active={view === 'done'} />
      </div>

      <FilterBar>
        <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search partner, code or relationship manager…" />
        <RefreshButton onRefresh={load} pushRight />
        {canCreate && (
          <CommonButton href="/partners/new" variant="primary" leadingIcon={<Plus />}>
            New partner
          </CommonButton>
        )}
      </FilterBar>

      {loading ? (
        <SkeletonTable columns={5} rows={6} />
      ) : status ? (
        <ErrorState message={status} onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(p) => p.id}
            onRowClick={(p) => router.push(`/partners/${p.id}`)}
            rowClassName={(p) => (p.onboarding.awaitingReview > 0 ? styles.rowNeedsMe : undefined)}
            tableClassName={styles.fitTable}
            empty={
              <EmptyState
                icon={Handshake}
                title={partners.length === 0 ? 'No partners yet' : 'No partners match'}
                message={
                  partners.length === 0
                    ? canCreate
                      ? 'Create one, then issue their portal login — they upload their Agreement, NDA, GST and PAN, and you approve them here.'
                      : 'You will see a partner here once you are named as its relationship manager.'
                    : 'Try a different search or tile.'
                }
                action={partners.length === 0 && canCreate ? <CommonButton href="/partners/new" variant="primary" leadingIcon={<Plus />}>New partner</CommonButton> : undefined}
              />
            }
          />
          <TablePager {...pager.props} noun="partners" />
        </>
      )}
    </AppShell>
  );
}
