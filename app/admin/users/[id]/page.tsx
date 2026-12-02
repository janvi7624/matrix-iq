'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { PublicUser, RoleRecord } from '@/lib/types';
import { ArrowRight, Briefcase, CheckCircle2, FolderKanban, KeyRound, Mail, MapPin, Monitor, Phone, Receipt, ShieldCheck, User as UserIcon, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import PageBackButton from '@/components/ui/PageBackButton';
import StatTile from '@/components/ui/StatTile';
import { SkeletonCards, SkeletonDetail } from '@/components/ui/Skeleton';
import historyStyles from '@/components/quotationHistory.module.css';
import rd from '@/components/tmsRecordDetail.module.css';
import styles from './profilePage.module.css';

interface ActivityItem { id: string; label: string; status: string; at: string; }
interface ActivitySection { total: number; recent: ActivityItem[]; }
interface LoginHistoryEntry { id: string; at: string; success: boolean; ip: string; }
interface UserActivity {
  projects: ActivitySection;
  siteVisits: ActivitySection;
  quotations: ActivitySection;
  demoRequests: ActivitySection;
  loginHistory: LoginHistoryEntry[];
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={rd.fact}>
      <dt>{label}</dt>
      <dd title={value || undefined}>{value || '—'}</dd>
    </div>
  );
}

function ActivityGroup({ title, icon: Icon, section, hrefBase }: { title: string; icon: LucideIcon; section: ActivitySection; hrefBase?: string }) {
  return (
    <section className={rd.panel}>
      <h3 className={rd.panelTitle}>
        <span className={styles.groupIcon}><Icon size={15} aria-hidden="true" /></span>
        {title}
        <span className={rd.count}>{section.total}</span>
      </h3>
      {section.recent.length === 0 ? (
        <p className={rd.muted}>None yet.</p>
      ) : (
        <ul className={styles.itemList}>
          {section.recent.map((item) => (
            <li key={item.id} className={styles.item}>
              <span className={styles.itemMain}>
                {hrefBase ? (
                  <Link href={`${hrefBase}/${item.id}`} className={styles.itemLink} title={item.label}>{item.label}</Link>
                ) : (
                  <span className={styles.itemLabel} title={item.label}>{item.label}</span>
                )}
                <span className={styles.itemTime}>{formatDateTime(item.at)}</span>
              </span>
              {item.status && <span className={styles.itemStatus}>{item.status.replace(/_/g, ' ')}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function EmployeeProfilePage() {
  const params = useParams<{ id: string }>();
  const [user, setUser] = useState<PublicUser | null | undefined>(undefined);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [activity, setActivity] = useState<UserActivity | null>(null);
  const [activityLoading, setActivityLoading] = useState(true);

  useEffect(() => {
    fetch('/api/admin/users')
      .then((r) => (r.ok ? r.json() : []))
      .then((data: PublicUser[]) => setUser(data.find((u) => u.id === params.id) || null))
      .catch(() => setUser(null));
    fetch('/api/admin/roles')
      .then((r) => (r.ok ? r.json() : []))
      .then((data: RoleRecord[]) => setRoles(data))
      .catch(() => setRoles([]));
  }, [params.id]);

  useEffect(() => {
    if (!params.id) return;
    setActivityLoading(true);
    fetch(`/api/admin/users/${params.id}/activity`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: UserActivity | null) => setActivity(data))
      .finally(() => setActivityLoading(false));
  }, [params.id]);

  const roleLabel = roles.find((r) => r.key === user?.role)?.label || user?.role || '—';
  const failedLogins = activity ? activity.loginHistory.slice(0, 10).filter((h) => !h.success).length : 0;

  return (
    <AppShell title={user ? user.name : 'Employee Profile'} subtitle="Administration › User Management › Employee Profile">
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/admin/users" />
        <span className={rd.grow} />
        {user && (
          <CommonButton
            href={`/admin/performance-review?user=${encodeURIComponent(user.username)}`}
            variant="primary"
            trailingIcon={<ArrowRight />}
          >
            View Full Performance Review
          </CommonButton>
        )}
      </div>

      {user === undefined && <SkeletonDetail panels={3} pairs={4} withTopRow={false} />}
      {user === null && <div className={historyStyles.status}>Employee not found.</div>}
      {user && (
        <>
          {/* ---- Profile header ---- */}
          <section className={styles.hero}>
            <span className={`${styles.avatar} ${user.status === 'active' ? '' : styles.avatarOff}`} aria-hidden="true">{initialsOf(user.name || user.username)}</span>
            <div className={styles.heroMain}>
              <div className={styles.heroTitleRow}>
                <h2 className={styles.heroName}>{user.name || user.username}</h2>
                <span className={`${styles.pill} ${user.status === 'active' ? styles.pillOn : styles.pillOff}`}>{user.status === 'active' ? 'Active' : 'Inactive'}</span>
                <span className={`${styles.pill} ${styles.pillRole}`}><ShieldCheck size={12} aria-hidden="true" /> {roleLabel}</span>
                {user.mustChangePassword && <span className={`${styles.pill} ${styles.pillWarn}`}><KeyRound size={12} aria-hidden="true" /> Password change pending</span>}
              </div>
              <p className={styles.heroSub}>
                {[user.designation, user.department].filter(Boolean).join(' · ') || 'No designation set'}
                {user.employeeId ? <span className={styles.empId}>{user.employeeId}</span> : null}
              </p>
              <div className={styles.contactRow}>
                {user.email && <a className={styles.contact} href={`mailto:${user.email}`}><Mail size={13} aria-hidden="true" /> {user.email}</a>}
                {user.phone && <a className={styles.contact} href={`tel:${user.phone}`}><Phone size={13} aria-hidden="true" /> {user.phone}</a>}
                {user.location && <span className={styles.contact}><MapPin size={13} aria-hidden="true" /> {user.location}</span>}
                <span className={styles.contact}><UserIcon size={13} aria-hidden="true" /> @{user.username}</span>
              </div>
            </div>
          </section>

          {/* ---- Activity counts ---- */}
          {activity && (
            <div className={styles.statRow}>
              <StatTile value={activity.projects.total} label="Projects" tone="brand" />
              <StatTile value={activity.siteVisits.total} label="Site visits" tone="info" />
              <StatTile value={activity.quotations.total} label="Quotations" tone="success" />
              <StatTile value={activity.demoRequests.total} label="Demo requests" tone="accent" />
              <StatTile value={failedLogins} label="Failed logins (last 10)" tone={failedLogins ? 'danger' : 'default'} />
            </div>
          )}

          <div className={rd.layout}>
            <div className={rd.main}>
              {activityLoading ? (
                <SkeletonCards count={4} minWidth={220} />
              ) : activity ? (
                <div className={styles.groups}>
                  <ActivityGroup title="Projects" icon={FolderKanban} section={activity.projects} hrefBase="/projects" />
                  <ActivityGroup title="Site visits" icon={MapPin} section={activity.siteVisits} />
                  <ActivityGroup title="Quotations" icon={Receipt} section={activity.quotations} />
                  <ActivityGroup title="Demo requests" icon={Monitor} section={activity.demoRequests} />
                </div>
              ) : (
                <div className={historyStyles.status}>Could not load activity.</div>
              )}
            </div>

            <aside className={rd.side}>
              <section className={rd.panel}>
                <h3 className={rd.panelTitle}><span className={styles.groupIcon}><Briefcase size={15} aria-hidden="true" /></span> Organisation</h3>
                <dl className={styles.facts}>
                  <InfoRow label="Employee ID" value={user.employeeId} />
                  <InfoRow label="Department" value={user.department} />
                  <InfoRow label="Designation" value={user.designation} />
                  <InfoRow label="Location" value={user.location} />
                </dl>
              </section>

              <section className={rd.panel}>
                <h3 className={rd.panelTitle}><span className={styles.groupIcon}><ShieldCheck size={15} aria-hidden="true" /></span> MatrixIQ account</h3>
                <dl className={styles.facts}>
                  <InfoRow label="Username" value={user.username} />
                  <InfoRow label="Role" value={roleLabel} />
                  <InfoRow label="Account created" value={formatDateTime(user.createdAt)} />
                  <InfoRow label="Last login" value={formatDateTime(user.lastLoginAt)} />
                </dl>
              </section>

              <section className={rd.panel}>
                <h3 className={rd.panelTitle}><span className={styles.groupIcon}><KeyRound size={15} aria-hidden="true" /></span> Recent logins</h3>
                {!activity || activity.loginHistory.length === 0 ? (
                  <p className={rd.muted}>No logins recorded yet.</p>
                ) : (
                  <ul className={styles.logins}>
                    {activity.loginHistory.slice(0, 10).map((h) => (
                      <li key={h.id} className={styles.login}>
                        {h.success ? <CheckCircle2 size={15} className={styles.loginOk} aria-label="Success" /> : <XCircle size={15} className={styles.loginBad} aria-label="Failed" />}
                        <span className={styles.loginTime}>{formatDateTime(h.at)}</span>
                        {h.ip && <span className={styles.loginIp}>{h.ip}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </aside>
          </div>
        </>
      )}
    </AppShell>
  );
}
