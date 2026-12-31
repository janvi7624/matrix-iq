import Link from '@/components/ui/AppLink';
import { ArrowRight, Check, ChevronRight, Sparkles } from 'lucide-react';
import type { FeaturePageContent } from '@/lib/featurePages';
import { guideForFeature } from '@/lib/publicSite/guidePages';
import { SiteFooter } from './LandingPage';
import SiteHeader from './SiteHeader';
import FeatureMotion from './FeatureMotion';
import base from './landing.module.css';
import pricing from './pricing.module.css';
import styles from './featurePage.module.css';

// One public product page (/features/<slug>). Same tokens, header, footer and
// buttons as the landing and pricing pages; content from lib/featurePages.ts.
export default function FeaturePage({ page, related }: { page: FeaturePageContent; related: FeaturePageContent[] }) {
  const guide = guideForFeature(page.slug);
  return (
    <div className={base.page} data-feature-root>
      <a href="#main" className={base.skip}>Skip to content</a>
      <SiteHeader current="features" />
      <FeatureMotion />

      <main id="main" tabIndex={-1} className={base.story}>
        <section className={styles.hero} aria-labelledby="feature-title">
          <div className={base.glowA} aria-hidden />
          <div className={base.grid} aria-hidden />
          <div className={`${base.container} ${styles.heroCopy}`}>
            <nav className={styles.crumbs} aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <ChevronRight size={14} aria-hidden />
              <Link href="/features">Features</Link>
              <ChevronRight size={14} aria-hidden />
              <span aria-current="page">{page.navLabel}</span>
            </nav>
            <span className={base.badge}><Sparkles size={14} /> {page.eyebrow}</span>
            <h1 id="feature-title" className={styles.title}>
              {page.h1[0]} <span>{page.h1[1]}</span>
            </h1>
            <p className={styles.lead}>{page.lead}</p>
            <div className={styles.ctas} data-hero-ctas>
              <Link href="/request-demo" className={base.primaryBtnLg}>Request a demo <ArrowRight size={18} /></Link>
              <Link href="/pricing" className={base.ghostBtnLg}>See pricing</Link>
            </div>
          </div>
        </section>

        {/* Workflow strip: the module's real hand-offs, step by step. */}
        <section className={styles.flowSection} aria-labelledby="flow-title" data-flow>
          <div className={base.container}>
            <h2 id="flow-title" className={styles.flowTitle}>{page.flowTitle}</h2>
            <div className={styles.flowTrack} aria-hidden><span data-flow-fill /></div>
            <ol className={styles.flow}>
              {page.flow.map((step, i) => (
                <li key={step.title} className={styles.flowStep} data-reveal>
                  <span className={styles.flowNum} aria-hidden>{i + 1}</span>
                  <strong>{step.title}</strong>
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className={base.section} data-scene="left" data-scene-op="0.35">
          <div className={base.container}>
            <div className={base.sectionHead} data-reveal>
              <span className={base.eyebrow}>The problem</span>
              <h2 className={base.h2}>{page.problemTitle}</h2>
            </div>
            <div className={styles.problems}>
              {page.problems.map((p) => (
                <div key={p.title} className={styles.problem} data-reveal>
                  <h3>{p.title}</h3>
                  <p>{p.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={`${base.section} ${base.sectionLight}`} data-scene="center" data-scene-op="0.3">
          <div className={base.container}>
            <div className={base.sectionHead} data-reveal>
              <span className={base.eyebrow}>What you get</span>
              <h2 className={base.h2}>{page.featuresTitle}</h2>
            </div>
            <div className={styles.features}>
              {page.features.map((f) => (
                <article key={f.title} className={styles.feature} data-reveal>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={base.section} data-scene="right" data-scene-op="0.4">
          <div className={base.container}>
            <div className={styles.split}>
              <div data-reveal>
                <span className={base.eyebrow}>Who it is for</span>
                <h2 className={base.h2}>Built for the people doing the work.</h2>
                <ul className={styles.audience}>
                  {page.audience.map((a) => (
                    <li key={a.role}>
                      <strong>{a.role}</strong>
                      <span>{a.gets}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className={styles.benefitCard} data-reveal>
                <h3>Why teams switch</h3>
                <ul>
                  {page.benefits.map((b) => (
                    <li key={b}><Check size={18} aria-hidden /> {b}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className={`${base.section} ${base.sectionLight}`} data-scene="left" data-scene-op="0.3">
          <div className={base.container}>
            <div className={base.sectionHead} data-reveal>
              <span className={base.eyebrow}>FAQ</span>
              <h2 className={base.h2}>Common questions: {page.navLabel}</h2>
            </div>
            <div className={pricing.faq} data-reveal>
              {page.faq.map((item) => (
                <details key={item.q} className={pricing.faqItem}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
            {guide && <p className={styles.lead}>Read the guide: <Link href={guide.path} style={{ textDecoration: 'underline' }}>{guide.h1}</Link></p>}
          </div>
        </section>

        {related.length > 0 && (
          <section className={base.section} data-scene="center" data-scene-op="0.35">
            <div className={base.container}>
              <div className={base.sectionHead} data-reveal>
                <span className={base.eyebrow}>Connected modules</span>
                <h2 className={base.h2}>It works with the rest of MatrixIQ.</h2>
              </div>
              <div className={styles.related}>
                {related.map((r) => (
                  <Link key={r.slug} href={`/features/${r.slug}`} className={styles.relatedCard} data-reveal>
                    <strong>{r.navLabel}</strong>
                    <span>{r.summary}</span>
                    <em>Learn more <ArrowRight size={14} aria-hidden /></em>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        <section className={`${base.cta} ${styles.cta}`} data-scene="right" data-scene-op="0.85">
          <div className={base.glowA} aria-hidden />
          <div className={base.container}>
            <h2 className={base.ctaTitle} data-reveal>{page.ctaTitle}</h2>
            <p className={base.ctaBody}>Book a 30-minute walkthrough. We map your own process onto MatrixIQ, live, and discuss your business requirements.</p>
            <div className={base.heroCtas} style={{ justifyContent: 'center' }} data-reveal>
              <Link href="/request-demo" className={base.primaryBtnLg}>Request a demo <ArrowRight size={18} /></Link>
              <Link href="/features" className={base.ghostBtnLg}>Explore all features</Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
