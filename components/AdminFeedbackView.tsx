'use client';

import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, MessageSquareText, Star, UserX } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import SearchInput from './ui/SearchInput';
import SegmentedToggle from './ui/SegmentedToggle';
import Drawer from './ui/Drawer';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import Dropdown, { inSelection } from '@/components/ui/Dropdown';
import f from './adminFeedback.module.css';
import { usePersistentFilter } from '@/lib/persistentFilter';

interface ModuleEntry {
  key: string;
  label: string;
  section: string;
  rating: number | null;
  comment: string;
}

interface Response {
  id: string;
  username: string;
  name: string;
  role: string;
  department: string;
  designation: string;
  overallRating: number | null;
  overallComment: string;
  moduleFeedback: ModuleEntry[];
  worksWell: string;
  slowsMeDown: string;
  missingFeatures: string;
  submittedAt: string;
}

interface Payload {
  open: boolean;
  lastDay: string;
  daysRemaining: number;
  total: number;
  eligible: number;
  pending: { username: string; name: string; department: string }[];
  responses: Response[];
}

type Tab = 'responses' | 'features' | 'pending';

const avg = (nums: number[]) => (nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null);

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

function tone(rating: number): 'Low' | 'Mid' | 'High' {
  return rating < 2.5 ? 'Low' : rating < 3.75 ? 'Mid' : 'High';
}

function Rating({ value }: { value: number | null }) {
  if (value === null) return <span className={f.muted}>—</span>;
  const rounded = Math.round(value);
  return (
    <span className={f.rating} title={`${value} out of 5`}>
      <span className={f.stars} aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <Star key={n} className={n <= rounded ? f.starOn : f.starOff} />
        ))}
      </span>
      <span className={`${f.ratingValue} ${f[`rating${tone(value)}`]}`}>{value}</span>
    </span>
  );
}

// Embedded (My Products) renders inside the host page's own shell.
function Shell({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  return embedded ? <>{children}</> : <AppShell fillPage title="Staff Feedback" subtitle="Administration › what the team said about MatrixIQ">{children}</AppShell>;
}

export default function AdminFeedbackView({ endpoint = '/api/admin/feedback', embedded = false }: { endpoint?: string; embedded?: boolean } = {}) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [deptFilter, setDeptFilter] = usePersistentFilter<string[]>('admin.feedback.department', []);
  const [search, setSearch] = usePersistentFilter('admin.feedback.search', '');
  const [tab, setTab] = usePersistentFilter<Tab>('admin.feedback.tab', 'responses');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const response = await fetch(endpoint);
      if (!response.ok) {
        setError(response.status === 403 ? 'Feedback responses are visible to admins only.' : 'Could not load responses.');
        return;
      }
      setData(await response.json());
    } catch {
      setError('Could not reach the server.');
    }
  }, [endpoint]);

  useEffect(() => {
    // load() is async and every setState in it happens after an await, so
    // this is not the cascading-render case the rule guards against.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const departments = useMemo(
    () => [...new Set((data?.responses ?? []).map((r) => r.department).filter(Boolean))].sort(),
    [data]
  );

  // Department filter drives every view (stats, features, responses).
  const inDept = useMemo(() => (data?.responses ?? []).filter((r) => inSelection(r.department, deptFilter)), [data, deptFilter]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return inDept;
    return inDept.filter((r) => `${r.name} ${r.username} ${r.department} ${r.designation} ${r.role}`.toLowerCase().includes(q));
  }, [inDept, search]);

  const overallAvg = useMemo(() => avg(inDept.map((r) => r.overallRating).filter((n): n is number => n !== null)), [inDept]);

  // Which features scored worst, across everyone in the department filter.
  // This answers "where should we spend the next sprint" — a list of
  // individual responses does not.
  const byModule = useMemo(() => {
    const map = new Map<string, { label: string; section: string; ratings: number[]; comments: { who: string; text: string }[] }>();
    inDept.forEach((r) => {
      r.moduleFeedback.forEach((m) => {
        const entry = map.get(m.key) ?? { label: m.label, section: m.section, ratings: [], comments: [] };
        if (m.rating !== null) entry.ratings.push(m.rating);
        if (m.comment) entry.comments.push({ who: `${r.name}${r.department ? ` · ${r.department}` : ''}`, text: m.comment });
        map.set(m.key, entry);
      });
    });
    const q = search.trim().toLowerCase();
    return [...map.entries()]
      .map(([key, v]) => ({ key, ...v, average: avg(v.ratings), responses: v.ratings.length }))
      .filter((m) => !q || `${m.label} ${m.section}`.toLowerCase().includes(q))
      // Worst first.
      .sort((a, b) => (a.average ?? 99) - (b.average ?? 99));
  }, [inDept, search]);

  const pending = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.pending ?? []).filter(
      (p) => inSelection(p.department, deptFilter) && (!q || `${p.name} ${p.username} ${p.department}`.toLowerCase().includes(q))
    );
  }, [data, deptFilter, search]);

  const responsePager = usePagination(shown, 25);
  const featurePager = usePagination(byModule, 25);

  const openResponse = openId ? data?.responses.find((r) => r.id === openId) ?? null : null;

  if (error) {
    return (
      <Shell embedded={embedded}>
        <ErrorState message={error} onRetry={load} />
      </Shell>
    );
  }
  if (!data) {
    return (
      <Shell embedded={embedded}>
        <SkeletonStatCards count={4} withIcon={false} />
        <SkeletonTable columns={5} rows={6} />
      </Shell>
    );
  }

  const rate = data.eligible ? Math.round((data.total / data.eligible) * 100) : 0;

  const responseColumns: TableColumn<Response>[] = [
    {
      key: 'person',
      header: 'Person',
      render: (r) => (
        <div className={f.personCell}>
          <span className={f.avatar} aria-hidden="true">{initials(r.name || r.username)}</span>
          <span className={f.personText}>
            <span className={f.personName}>{r.name || r.username}</span>
            <span className={f.personSub}>{r.designation || `@${r.username}`}</span>
          </span>
        </div>
      )
    },
    { key: 'dept', header: 'Department', render: (r) => r.department || '—' },
    { key: 'role', header: 'Role', render: (r) => r.role || '—' },
    { key: 'overall', header: 'Overall', render: (r) => <Rating value={r.overallRating} /> },
    { key: 'submitted', header: 'Submitted', render: (r) => new Date(r.submittedAt).toLocaleDateString('en-IN') },
    {
      key: 'open',
      header: '',
      render: (r) => (
        <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }}>
          Read
        </CommonButton>
      )
    }
  ];

  type FeatureRow = (typeof byModule)[number];
  const featureColumns: TableColumn<FeatureRow>[] = [
    { key: 'feature', header: 'Feature', render: (m) => <strong>{m.label}</strong> },
    { key: 'section', header: 'Section', render: (m) => m.section || '—' },
    {
      key: 'average',
      header: 'Average',
      render: (m) =>
        m.average === null ? (
          <span className={f.muted}>No ratings</span>
        ) : (
          <div className={f.scoreBar} title={`${m.average} / 5`}>
            <div className={f.scoreTrack}>
              <div className={`${f.scoreFill} ${f[`fill${tone(m.average)}`]}`} style={{ width: `${(m.average / 5) * 100}%` }} />
            </div>
            <span className={`${f.ratingValue} ${f[`rating${tone(m.average)}`]}`}>{m.average}</span>
          </div>
        )
    },
    { key: 'ratings', header: 'Ratings', render: (m) => m.responses },
    {
      key: 'comments',
      header: 'Comments',
      render: (m) =>
        m.comments.length === 0 ? (
          <span className={f.muted}>—</span>
        ) : (
          <details>
            <summary>{m.comments.length} comment{m.comments.length === 1 ? '' : 's'}</summary>
            <div className={f.commentList}>
              {m.comments.map((c, i) => (
                <div key={i} className={f.comment}>
                  <span className={f.commentWho}>{c.who}</span>
                  {c.text}
                </div>
              ))}
            </div>
          </details>
        )
    }
  ];

  return (
    <Shell embedded={embedded}>
      <div className={f.windowBar}>
        <span className={`${f.windowPill} ${data.open ? f.windowOpen : f.windowClosed}`}>
          {data.open ? <CalendarClock aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
          {data.open ? 'Collecting' : 'Closed'}
        </span>
        <span className={f.windowText}>
          {data.open
            ? `Open until ${data.lastDay} · ${data.daysRemaining} day${data.daysRemaining === 1 ? '' : 's'} left`
            : `Closed on ${data.lastDay}`}
        </span>
        <div className={f.rateWrap} title={`${data.total} of ${data.eligible} eligible staff responded`}>
          <div className={f.rateTrack}>
            <div className={f.rateFill} style={{ width: `${Math.min(rate, 100)}%` }} />
          </div>
          <span className={f.rateText}>{data.total} / {data.eligible} responded</span>
        </div>
      </div>

      <div className={f.statRow}>
        <StatTile value={data.total} label="Responses" tone="brand" />
        <StatTile value={data.eligible ? `${rate}%` : '—'} label="Response rate" tone="info" />
        <StatTile value={overallAvg === null ? '—' : `${overallAvg} / 5`} label="Average overall" tone={overallAvg !== null && overallAvg < 2.5 ? 'danger' : overallAvg !== null && overallAvg < 3.75 ? 'warning' : 'success'} />
        <StatTile value={data.open ? data.pending.length : '—'} label="Not yet responded" tone={data.open && data.pending.length ? 'warning' : 'default'} />
      </div>

      <div className={f.toolbar}>
        <SegmentedToggle<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'responses', label: `Responses (${shown.length})` },
            { value: 'features', label: `By feature (${byModule.length})` },
            ...(data.open ? [{ value: 'pending' as Tab, label: `Not responded (${pending.length})` }] : [])
          ]}
        />
        <span className={f.toolbarGrow} />
        <SearchInput
          value={search}
          onChange={(v) => setSearch(v)}
          placeholder={tab === 'features' ? 'Search features…' : 'Search people…'}
        />
        {departments.length > 1 && (
          <Dropdown
            multiselect
            value={deptFilter}
            onChange={setDeptFilter}
            options={departments.map((d) => ({ value: d, label: d }))}
            placeholder="All departments"
            label="Department"
          />
        )}
      </div>

      {tab === 'responses' && (
        <>
          <Table
            columns={responseColumns}
            rows={responsePager.rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpenId(r.id)}
            empty={<EmptyState icon={MessageSquareText} title={data.total === 0 ? 'No responses yet' : 'No responses match'} message={data.total === 0 ? 'Responses appear here as staff submit the feedback form.' : 'Try a different search or department.'} />}
          />
          <TablePager {...responsePager.props} noun="responses" />
        </>
      )}

      {tab === 'features' && (
        <>
          <Table
            columns={featureColumns}
            rows={featurePager.rows}
            rowKey={(m) => m.key}
            empty={<EmptyState icon={Star} title="No feature ratings yet" message="Per-feature scores appear once responses include them." />}
          />
          <TablePager {...featurePager.props} noun="features" />
        </>
      )}

      {tab === 'pending' && data.open && (
        pending.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Everyone has responded" message="No eligible staff are left to nudge." />
        ) : (
          <div className={f.pendingGrid}>
            {pending.map((p) => (
              <div key={p.username} className={f.pendingCard}>
                <span className={f.avatar} aria-hidden="true">{initials(p.name || p.username)}</span>
                <span className={f.personText}>
                  <span className={f.personName}>{p.name || p.username}</span>
                  <span className={f.personSub}>{p.department || 'No department'}</span>
                </span>
              </div>
            ))}
          </div>
        )
      )}

      {openResponse && (
        <Drawer title="Feedback response" ariaLabel={`Feedback from ${openResponse.name}`} onClose={() => setOpenId(null)}>
          <div className={f.detailHead}>
            <span className={f.avatar} aria-hidden="true">{initials(openResponse.name || openResponse.username)}</span>
            <div>
              <div className={f.personName}>{openResponse.name || openResponse.username}</div>
              <div className={f.detailMeta}>
                {[openResponse.designation, openResponse.department, openResponse.role].filter(Boolean).join(' · ')}
                {' · '}
                {new Date(openResponse.submittedAt).toLocaleDateString('en-IN')}
              </div>
            </div>
          </div>

          <div className={f.detailBlock}>
            <div className={f.detailLabel}>Overall rating</div>
            <Rating value={openResponse.overallRating} />
            {openResponse.overallComment && <div className={f.detailText} style={{ marginTop: 6 }}>{openResponse.overallComment}</div>}
          </div>
          <DetailBlock label="What works well" text={openResponse.worksWell} />
          <DetailBlock label="What slows them down" text={openResponse.slowsMeDown} />
          <DetailBlock label="What's missing" text={openResponse.missingFeatures} />

          {openResponse.moduleFeedback.some((m) => m.rating !== null || m.comment) && (
            <>
              <div className={f.detailSectionTitle}>Feature ratings</div>
              {openResponse.moduleFeedback
                .filter((m) => m.rating !== null || m.comment)
                .map((m) => (
                  <div key={m.key} className={f.moduleRow}>
                    <div className={f.moduleTop}>
                      <span className={f.moduleName}>{m.label}</span>
                      <Rating value={m.rating} />
                    </div>
                    {m.comment && <div className={f.detailText}>{m.comment}</div>}
                  </div>
                ))}
            </>
          )}
        </Drawer>
      )}

      {!data.open && tab === 'pending' && (
        <EmptyState icon={UserX} title="Collection closed" message="The feedback window has closed." />
      )}
    </Shell>
  );
}

function DetailBlock({ label, text }: { label: string; text: string }) {
  if (!text) return null;
  return (
    <div className={f.detailBlock}>
      <div className={f.detailLabel}>{label}</div>
      <div className={f.detailText}>{text}</div>
    </div>
  );
}
