import type { Metadata } from 'next';
import styles from '@/components/hiring/careers.module.css';
import CareersJobList from '@/components/hiring/CareersJobList';
import { inHostOrgForPage } from '@/lib/hiring/publicCareers';
import { loadCareersFeed } from '@/lib/hiring/careersFeed';
import { HiringNotReadyError } from '@/lib/hiring/db';

// PUBLIC — see proxy.ts. The organization's open positions, for the address
// this page was opened on (lib/hiring/publicCareers.ts).
export const dynamic = 'force-dynamic';

async function load() {
  try {
    return await inHostOrgForPage(() => loadCareersFeed(''));
  } catch (error) {
    if (error instanceof HiringNotReadyError) return null;
    throw error;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const feed = await load().catch(() => null);
  return { title: feed ? feed.headline : 'Careers' };
}

export default async function CareersPage() {
  const feed = await load();
  if (!feed || !feed.enabled) {
    return (
      <main className={styles.page}>
        <div className={styles.wrap}>
          <div className={styles.card}>
            <div className={styles.empty}>There is no careers page here right now.</div>
          </div>
        </div>
      </main>
    );
  }
  return (
    <main className={styles.page} style={{ ['--careers-brand' as string]: feed.primaryColor }}>
      <div className={styles.wrap}>
        <header className={styles.hero}>
          {feed.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.logo} src={feed.logoUrl} alt="" />
          ) : null}
          <div>
            <h1>{feed.headline}</h1>
            <p className={styles.muted}>{feed.intro || `Explore open positions at ${feed.company} and apply online.`}</p>
          </div>
        </header>
        <CareersJobList jobs={feed.jobs} />
        <p className={styles.footer}>{feed.company}</p>
      </div>
    </main>
  );
}
