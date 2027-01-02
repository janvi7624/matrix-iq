import type { Metadata } from 'next';
import Link from '@/components/ui/AppLink';
import { ChevronRight } from 'lucide-react';
import type { InfoPageContent } from '@/lib/publicSite/infoPages';
import { SITE } from '@/lib/landingContent';
import { INDEXABLE, PUBLIC_CONTENT_UPDATED, SHARE_IMAGE, absoluteUrl, breadcrumbJsonLd, jsonLdHtml } from '@/lib/seo';
import { SiteFooter } from './LandingPage';
import PublicSceneClaim from './PublicSceneClaim';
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
    openGraph: { title: page.seoTitle, description: page.seoDescription, url: page.path, type: page.schemaType === 'Article' ? 'article' : 'website', siteName: 'MatrixIQ', images: [SHARE_IMAGE] },
    twitter: { card: 'summary_large_image', title: page.seoTitle, description: page.seoDescription, images: [SHARE_IMAGE.url] }
  };
}

// About, Contact, Terms, the category page and the Resources guides: one
// layout, text from lib/publicSite/infoPages.ts and guidePages.ts.
export default function InfoPage({ page, parent }: { page: InfoPageContent; parent?: InfoPageContent }) {
  const crumbs = [{ name: 'Home', path: '/' }, ...(parent ? [{ name: parent.navLabel, path: parent.path }] : []), { name: page.navLabel, path: page.path }];
  const org = { '@id': `${SITE.url}/#organization` };
  return (
    <div className={base.page}>
      <a href="#main" className={base.skip}>Skip to content</a>
      <SiteHeader />
      <PublicSceneClaim preset="reading" />
      <main id="main" tabIndex={-1} className={feature.hero}>
        <div className={base.glowA} aria-hidden />
        <div className={base.container}>
          <nav className={feature.crumbs} aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <ChevronRight size={14} aria-hidden />
            {parent && <><Link href={parent.path}>{parent.navLabel}</Link><ChevronRight size={14} aria-hidden /></>}
            <span aria-current="page">{page.navLabel}</span>
          </nav>
          <h1 className={feature.title}>{page.h1}</h1>
          <p className={feature.lead}>{page.lead}</p>
          <div className={styles.sections}>
            {page.sections.map((s) => (
              <section key={s.title}>
                <h2>{s.title}</h2>
                {s.body?.map((text) => <p key={text}>{text}</p>)}
                {s.points && (s.steps
                  ? <ol className={styles.points}>{s.points.map((t) => <li key={t}>{t}</li>)}</ol>
                  : <ul className={styles.points}>{s.points.map((t) => <li key={t}>{t}</li>)}</ul>)}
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
        dangerouslySetInnerHTML={jsonLdHtml(
          page.schemaType === 'Article'
            ? { '@context': 'https://schema.org', '@type': 'Article', headline: page.h1, description: page.seoDescription, url: absoluteUrl(page.path), mainEntityOfPage: absoluteUrl(page.path), dateModified: PUBLIC_CONTENT_UPDATED, inLanguage: 'en-IN', author: { '@type': 'Organization', name: SITE.company, url: SITE.url }, publisher: { '@type': 'Organization', name: SITE.company, url: SITE.url } }
            : { '@context': 'https://schema.org', '@type': page.schemaType, name: page.seoTitle, description: page.seoDescription, url: absoluteUrl(page.path), about: org }
        )}
      />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd(crumbs))} />
    </div>
  );
}
