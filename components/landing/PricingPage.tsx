import Link from '@/components/ui/AppLink';
import { ArrowRight } from 'lucide-react';
import { CATEGORY_LINK } from '@/lib/landingContent';
import { adminOffer, type ModulePricingCatalog } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import PricingBuilder from './PricingBuilder';
import { SiteFooter } from './LandingPage';
import SiteHeader from './SiteHeader';
import PublicSceneClaim from './PublicSceneClaim';
import base from './landing.module.css';
import styles from './pricing.module.css';
import { PRICING_FAQ } from './pricingFaq';

// Public pricing page — same look as the landing page (shares its tokens,
// header, buttons and footer). Modules, prices and rules come from the
// Platform (Platform → Pricing); nothing is written here.
// `catalog` null = prices can't be read now: the page asks to contact us
// rather than show a wrong price.

export default function PricingPage({ catalog }: { catalog: ModulePricingCatalog | null }) {
  const offer = catalog ? adminOffer(catalog) : null;
  return (
    <div className={base.page}>
      <a href="#main" className={base.skip}>Skip to content</a>

      <SiteHeader current="pricing" />
      <PublicSceneClaim preset="pricing" />

      {/* story: see-through section backgrounds, so the 3D ball is never cut off. */}
      <main id="main" tabIndex={-1} className={base.story}>
        <section className={styles.hero} aria-labelledby="pricing-title">
          <div className={base.container}>
            <h1 id="pricing-title" className={styles.title}>Pay only for the modules you use</h1>
            <p className={styles.lead}>
              Choose your modules, users and storage, and see the price at once. All prices are in INR{catalog ? `, before ${catalog.gstRate}% GST` : ''}.
              {catalog && catalog.yearlyDiscountPct > 0 ? ` Pay yearly and save ${catalog.yearlyDiscountPct}%.` : ''}
              {catalog && catalog.settings.installationCloud > 0 ? ` Installation is ${formatRupees(catalog.settings.installationCloud)}, one time.` : ''}
            </p>
            {offer && <p className={styles.offer}>{offer}</p>}
          </div>
        </section>

        {catalog ? (
          <PricingBuilder catalog={catalog} />
        ) : (
          <section className={styles.build}>
            <div className={base.container}>
              <p className={styles.unavailable}>Prices can’t be shown right now. <Link href="/request-demo">Tell us what you need</Link> and we will send you a price.</p>
            </div>
          </section>
        )}

        <section className={`${base.section} ${base.sectionLight}`}>
          <div className={base.container}>
            <div className={base.sectionHead}>
              <h2 className={base.h2}>Questions about paying</h2>
            </div>
            <div className={styles.faq}>
              {PRICING_FAQ.map((item) => (
                <details key={item.q} className={styles.faqItem}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
            <p style={{ margin: '20px 0 0' }}><Link href={CATEGORY_LINK.href} className={base.textLink} style={{ paddingLeft: 0 }}>{CATEGORY_LINK.label}</Link></p>
          </div>
        </section>

        <section className={base.cta}>
          <div className={base.glowA} aria-hidden />
          <div className={base.container}>
            <h2 className={base.ctaTitle}>Not sure which modules you need?</h2>
            <p className={base.ctaBody}>Tell us your team size and departments. We will walk you through MatrixIQ and suggest a selection.</p>
            <div className={base.heroCtas} style={{ justifyContent: 'center' }}>
              <Link href="/request-demo" className={base.primaryBtnLg}>Request a demo <ArrowRight size={18} /></Link>
              <Link href="/" className={base.ghostBtnLg}>Explore MatrixIQ</Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
