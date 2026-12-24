import { redirect } from 'next/navigation';
import { HeartPulse as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import RunMigrationsCard from '@/components/platform/RunMigrationsCard';
import { getHealthReport } from '@/lib/platform/health';
import { worstStatus } from '@/lib/platform/healthRules';
import HealthRefreshButton from '@/components/platform/HealthRefreshButton';
import HealthPill from '@/components/platform/HealthPill';
import styles from '@/components/platform/platform.module.css';

// Environment, database, background jobs and recent problems at a glance
// (lib/platform/health.ts). Read fresh on every visit.
export default async function PlatformHealthPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const report = await getHealthReport();
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>System health</h1>
          <p className={styles.sub}>
            Overall <HealthPill status={report.overall} /> · checked{' '}
            {new Date(report.checkedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' })}
          </p>
        </div>
        </div>
        <HealthRefreshButton />
      </div>
      <div className={styles.healthGrid}>
        {report.sections.map((section) => (
          <section key={section.title} className={styles.card}>
            <h2 className={styles.healthTitle}>
              {section.title}
              <HealthPill status={worstStatus(section.items.map((i) => i.status))} />
            </h2>
            {section.items.map((item) => (
              <div key={item.key} className={styles.healthRow}>
                <strong>{item.label}</strong>
                <HealthPill status={item.status} />
                <span className={styles.muted}>{item.detail}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      {platformCan(viewer, 'viewInfrastructure') && <RunMigrationsCard canRun={platformCan(viewer, 'manageInfrastructure')} />}
    </>
  );
}
