import type { Metadata } from 'next';
import Link from '@/components/ui/AppLink';
import { ChevronRight } from 'lucide-react';
import type { InfoPageContent } from '@/lib/publicSite/infoPages';
import { SITE } from '@/lib/landingContent';
import { INDEXABLE, SHARE_IMAGE, absoluteUrl, breadcrumbJsonLd, jsonLdHtml } from '@/lib/seo';
import { SiteFooter } from './LandingPage';
import SiteHeader from './SiteHeader';
import base from './landing.module.css';
import feature from './featurePage.module.css';
import styles from './infoPage.module.css';

export function infoMetadata(page: InfoPageContent): Metadata {
  return {
    title: { absolute: page.seoTitle },
    description: page.seoDescription,
    alternates: { canonical: page.path },
    robots: INDEXABLE,
    openGraph: { title: page.seoTitle, description: page.seoDescription, url: page.path, type: 'website', siteName: 'MatrixIQ', images: [SHARE_IMAGE] },
    twitter: { card: 'summary_large_image', title: page.seoTitle, description: page.seoDescription, images: [SHARE_IMAGE.url] }
  };
}

// About, Contact and Terms: one layout, text from lib/publicSite/infoPages.ts.
export default function InfoPage({ page }: { page: InfoPageContent }) {
  return (
    <div className={base.page}>
      <a href="#main" className={base.skip}>Skip to content</a>
      <SiteHeader />
      <main id="main" tabIndex={-1} className={feature.hero}>
        <div className={base.glowA} aria-hidden />
        <div className={base.container}>
          <nav className={feature.crumbs} aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <ChevronRight size={14} aria-hidden />
            <span aria-current="page">{page.navLabel}</span>
          </nav>
          <h1 className={feature.title}>{page.h1}</h1>
          <p className={feature.lead}>{page.lead}</p>
          <div className={styles.sections}>
            {page.sections.map((s) => (
              <section key={s.title}>
                <h2>{s.title}</h2>
                {s.body?.map((text) => <p key={text}>{text}</p>)}
                {s.links && (
                  <ul>
                    {s.links.map((l) => (
                      <li key={l.href}>
                        {l.href.startsWith('/') ? <Link href={l.href}>{l.label}</Link> : <a href={l.href} {...(l.href.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{l.label}</a>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdHtml({ '@context': 'https://schema.org', '@type': page.schemaType, name: page.seoTitle, url: absoluteUrl(page.path), about: { '@id': `${SITE.url}/#organization` } })}
      />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: page.navLabel, path: page.path }]))} />
    </div>
  );
}
