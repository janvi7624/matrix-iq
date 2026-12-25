'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, FileText, FolderKanban, PhoneCall, UserPlus, Palette } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import StatTile from './ui/StatTile';
import EmptyState from './ui/EmptyState';
import SearchInput from './ui/SearchInput';
import Select from './ui/Select';
import CommonButton from './ui/CommonButton';
import type { TeamFollowUpMember } from '@/lib/salesFollowUpSheet';
import styles from './followUpSheet.module.css';

type Kind = 'deal' | 'callback' | 'lead' | 'quotation' | 'design';
type SortKey = 'pending' | 'overdue' | 'name';

interface TeamItem {
  key: string;
  kind: Kind;
  title: string;
  sub: string;
  href?: string;
  /** Days late (0 = due today). Leads count their waiting days; quotations days since last touch. */
  late: number;
  badge: string;
  tone: 'overdue' | 'today' | 'new';
}

const KIND_LABEL: Record<Kind, string> = { deal: 'Deals', callback: 'Call-backs', lead: 'New leads', quotation: 'Quotations', design: 'Designs' };
const KIND_ICON: Record<Kind, typeof FolderKanban> = { deal: FolderKanban, callback: PhoneCall, lead: UserPlus, quotation: FileText, design: Palette };

function dueLabel(days: number): string {
  return days <= 0 ? 'Due today' : `${days} day${days === 1 ? '' : 's'} overdue`;
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
}

/** One flat, filterable list per person, built once from their sheet. */
function itemsOf(m: TeamFollowUpMember): TeamItem[] {
  const s = m.sheet;
  return [
    ...s.deals.map((d): TeamItem => ({
      key: `d${d.id}`, kind: 'deal', title: d.name, sub: [d.client, d.stage].filter(Boolean).join(' · '),
      href: `/projects/${d.id}`, late: d.daysOverdue, badge: dueLabel(d.daysOverdue), tone: d.daysOverdue > 0 ? 'overdue' : 'today'
    })),
    ...s.callbacks.map((c): TeamItem => ({
      key: `c${c.id}`, kind: 'callback', title: c.name, sub: [c.company, c.phone].filter(Boolean).join(' · '),
      late: c.daysOverdue, badge: dueLabel(c.daysOverdue), tone: c.daysOverdue > 0 ? 'overdue' : 'today'
    })),
    ...s.leads.map((l): TeamItem => ({
      key: `l${l.id}`, kind: 'lead', title: l.name, sub: [l.company, l.phone, l.source].filter(Boolean).join(' · '),
      late: l.daysWaiting, badge: l.daysWaiting === 0 ? 'Assigned today' : `${l.daysWaiting} day${l.daysWaiting === 1 ? '' : 's'} waiting`, tone: l.daysWaiting > 0 ? 'today' : 'new'
    })),
    ...s.quotations.map((q): TeamItem => ({
      key: `q${q.id}`, kind: 'quotation', title: q.number, sub: [q.client, `Rs. ${q.total.toLocaleString('en-IN')}`].filter(Boolean).join(' · '),
      href: `/my-quotations?highlight=${encodeURIComponent(q.id)}`, late: q.daysSince, badge: `${q.daysSince} days since ${q.lastFollowUp ? 'last follow-up' : 'sent'}`, tone: 'overdue'
    })),
    ...(s.designs || []).map((d): TeamItem => ({
      key: `i${d.id}`, kind: 'design', title: d.name, sub: d.client,
      href: `/interior/designs/${d.id}`, late: d.daysSince, badge: d.status === 'changes_requested' ? 'Client asked for changes' : `Shared ${d.daysSince} days ago, no reply`, tone: 'overdue'
    }))
  ];
}

const isOverdue = (i: TeamItem) => i.tone === 'overdue';

/**
 * Follow-up Sheet → Team: everyone the viewer oversees, with filters (person,
 * department, item type, overdue only, free-text search) and a sort. Read-only.
 */
export default function FollowUpTeamView({ team }: { team: TeamFollowUpMember[] }) {
  const [query, setQuery] = useState('');
  const [person, setPerson] = useState('');
  const [department, setDepartment] = useState('');
  const [kind, setKind] = useState<Kind | ''>('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>('pending');
  // Collapsed person ids; everyone starts open when filtering to one person.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(team.slice(3).map((m) => m.id)));

  const all = useMemo(() => team.map((m) => ({ member: m, items: itemsOf(m) })), [team]);
  const departments = useMemo(() => [...new Set(team.map((m) => m.department).filter(Boolean))].sort(), [team]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = all
      .filter(({ member }) => (!person || member.id === person) && (!department || member.department === department))
      .map(({ member, items }) => {
        const nameHit = q && member.name.toLowerCase().includes(q);
        const shown = items.filter(
          (i) =>
            (!kind || i.kind === kind) &&
            (!overdueOnly || isOverdue(i)) &&
            (!q || nameHit || i.title.toLowerCase().includes(q) || i.sub.toLowerCase().includes(q))
        );
        return { member, items: shown, maxLate: Math.max(0, ...shown.filter(isOverdue).map((i) => i.late)) };
      })
      .filter((r) => r.items.length > 0);
    out.sort((a, b) =>
      sort === 'name' ? a.member.name.localeCompare(b.member.name) : sort === 'overdue' ? b.maxLate - a.maxLate : b.items.length - a.items.length
    );
    return out;
  }, [all, query, person, department, kind, overdueOnly, sort]);

  const shownItems = rows.reduce((n, r) => n + r.items.length, 0);
  const shownOverdue = rows.reduce((n, r) => n + r.items.filter(isOverdue).length, 0);
  const oldest = rows.reduce((n, r) => Math.max(n, r.maxLate), 0);
  const filtered = !!(query || person || department || kind || overdueOnly);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const clear = () => {
    setQuery('');
    setPerson('');
    setDepartment('');
    setKind('');
    setOverdueOnly(false);
  };

  return (
    <>
      <div className={styles.stats} style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <StatTile label="People with work due" value={rows.length} />
        <StatTile label="Items outstanding" value={shownItems} tone="warning" />
        <StatTile label="Overdue" value={shownOverdue} tone="danger" onClick={() => setOverdueOnly((v) => !v)} active={overdueOnly} />
        <StatTile label="Oldest overdue" value={oldest ? `${oldest} days` : '—'} />
      </div>

      <div className={styles.filterBar}>
        <SearchInput value={query} onChange={setQuery} placeholder="Search person, client, project, phone…" shortcut="/" />
        <Select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Employee">
          <option value="">All employees ({team.length})</option>
          {[...team].sort((a, b) => a.name.localeCompare(b.name)).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} ({m.pending})
            </option>
          ))}
        </Select>
        {departments.length > 1 && (
          <Select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </Select>
        )}
        <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
          <option value="pending">Most pending first</option>
          <option value="overdue">Most overdue first</option>
          <option value="name">Name A–Z</option>
        </Select>
      </div>

      <div className={styles.chipRow}>
        <button type="button" className={kind === '' ? styles.chipOn : styles.chip} onClick={() => setKind('')}>
          All types
        </button>
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => {
          const Icon = KIND_ICON[k];
          const count = all.reduce((n, r) => n + r.items.filter((i) => i.kind === k).length, 0);
          if (!count) return null;
          return (
            <button key={k} type="button" className={kind === k ? styles.chipOn : styles.chip} onClick={() => setKind(kind === k ? '' : k)}>
              <Icon size={13} /> {KIND_LABEL[k]} <span className={styles.chipCount}>{count}</span>
            </button>
          );
        })}
        <label className={styles.chipToggle}>
          <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} /> Overdue only
        </label>
        <span className={styles.chipSpacer} />
        {filtered && (
          <CommonButton variant="ghost" size="sm" onClick={clear}>
            Clear filters
          </CommonButton>
        )}
        <CommonButton variant="ghost" size="sm" onClick={() => setCollapsed(new Set())}>
          Expand all
        </CommonButton>
        <CommonButton variant="ghost" size="sm" onClick={() => setCollapsed(new Set(team.map((m) => m.id)))}>
          Collapse all
        </CommonButton>
      </div>

      {rows.length === 0 ? (
        <EmptyState title="Nothing matches these filters" message="Try a different name or clear the filters." />
      ) : (
        rows.map(({ member: m, items, maxLate }) => {
          const open = !collapsed.has(m.id) || !!person;
          const counts = (Object.keys(KIND_LABEL) as Kind[]).map((k) => [k, items.filter((i) => i.kind === k).length] as const).filter(([, n]) => n);
          return (
            <section key={m.id} className={styles.personCard}>
              <button type="button" className={styles.personHead} onClick={() => toggle(m.id)} aria-expanded={open}>
                {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span className={styles.avatar}>{initials(m.name)}</span>
                <span className={styles.personName}>
                  {m.name}
                  {m.department && <span className={styles.personDept}>{m.department}</span>}
                </span>
                <span className={styles.personChips}>
                  {counts.map(([k, n]) => {
                    const Icon = KIND_ICON[k];
                    return (
                      <span key={k} className={styles.miniChip} title={KIND_LABEL[k]}>
                        <Icon size={12} /> {n}
                      </span>
                    );
                  })}
                  {maxLate > 0 && <span className={styles.badgeOverdue}>oldest {maxLate}d</span>}
                  <span className={styles.personTotal}>{items.length} pending</span>
                </span>
              </button>
              {open && (
                <ul className={styles.list}>
                  {items.map((i) => {
                    const Icon = KIND_ICON[i.kind];
                    return (
                      <li key={i.key} className={`${styles.item} ${styles.itemCompact}`}>
                        <div className={styles.itemHead}>
                          <div>
                            {i.href ? (
                              <Link href={i.href} className={styles.itemTitle}>
                                {i.title} <ExternalLink size={12} />
                              </Link>
                            ) : (
                              <span className={styles.itemTitle}>{i.title}</span>
                            )}
                            <div className={styles.itemSub}>
                              <Icon size={12} style={{ verticalAlign: '-2px' }} /> {KIND_LABEL[i.kind].replace(/s$/, '')}
                              {i.sub ? ` · ${i.sub}` : ''}
                            </div>
                          </div>
                          <span className={i.tone === 'overdue' ? styles.badgeOverdue : i.tone === 'today' ? styles.badgeToday : styles.badgeNew}>{i.badge}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })
      )}
    </>
  );
}
