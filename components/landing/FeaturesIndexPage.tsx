import Link from '@/components/ui/AppLink';
import { ArrowRight, ChevronRight, Sparkles } from 'lucide-react';
import { FEATURE_PAGES } from '@/lib/featurePages';
import { CATEGORY_LINK } from '@/lib/landingContent';
import { SiteFooter } from './LandingPage';
import SiteHeader from './SiteHeader';
import FeatureMotion from './FeatureMotion';
import base from './landing.module.css';
import styles from './featurePage.module.css';

// /features — the hub that links every public product page.
export default function FeaturesIndexPage() {
  return (
    <div className={base.page} data-feature-root>
      <a href="#main" className={base.skip}>Skip to content</a>
      <SiteHeader current="features" />
      <FeatureMotion />

      <main id="main" tabIndex={-1} className={base.story}>
        <section className={styles.hero} aria-labelledby="features-title">
          <div className={base.glowA} aria-hidden />
          <div className={base.grid} aria-hidden />
          <div className={`${base.container} ${styles.heroCopy}`}>
            <nav className={styles.crumbs} aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <ChevronRight size={14} aria-hidden />
              <span aria-current="page">Features</span>
            </nav>
            <span className={base.badge}><Sparkles size={14} /> One connected platform</span>
            <h1 id="features-title" className={styles.title}>
              Every module your business runs on, <span>connected.</span>
            </h1>
            <p className={styles.lead}>
              MatrixIQ joins sales, delivery, procurement, partners and back office in one system. Each module hands work to the next — so a lead becomes a quotation, a project, an order and a delivery without re-typing.
            </p>
            <div className={styles.ctas} data-hero-ctas>
              <Link href="/request-demo" className={base.primaryBtnLg}>Request a demo <ArrowRight size={18} /></Link>
              <Link href="/pricing" className={base.ghostBtnLg}>See pricing</Link>
            </div>
          </div>
        </section>

        <section className={base.section} style={{ paddingTop: 24 }} data-scene="center" data-scene-op="0.35">
          <div className={base.container}>
            <div className={styles.related}>
              {FEATURE_PAGES.map((p) => (
                <Link key={p.slug} href={`/features/${p.slug}`} className={styles.relatedCard} data-reveal>
                  <strong>{p.navLabel}</strong>
                  <span>{p.summary}</span>
                  <em>Learn more <ArrowRight size={14} aria-hidden /></em>
                </Link>
              ))}
            </div>
            <p style={{ margin: '20px 0 0' }}><Link href={CATEGORY_LINK.href} className={base.textLink} style={{ paddingLeft: 0 }}>{CATEGORY_LINK.label}</Link></p>
          </div>
        </section>

        <section className={`${base.cta} ${styles.cta}`} data-scene="right" data-scene-op="0.85">
          <div className={base.glowA} aria-hidden />
          <div className={base.container}>
            <h2 className={base.ctaTitle} data-reveal>Discuss your business requirements.</h2>
            <p className={base.ctaBody}>Tell us how your teams work today. We will show you which MatrixIQ modules fit — on a 30-minute call.</p>
            <div className={base.heroCtas} style={{ justifyContent: 'center' }} data-reveal>
              <Link href="/request-demo" className={base.primaryBtnLg}>Request a demo <ArrowRight size={18} /></Link>
              <Link href="/pricing" className={base.ghostBtnLg}>See pricing</Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
