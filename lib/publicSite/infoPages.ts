import { CONNECTED, CONTROL, HERO, SITE } from '../landingContent';

// The About, Contact and Terms pages. One source for the web page
// (components/landing/InfoPage.tsx) and its Markdown copy (./markdown.ts).
// Company facts come from SITE; do not add claims that are not true today.
// The Terms text is a plain statement of how the public website works: have it
// reviewed before adding legal commitments to it.

export interface InfoLink {
  label: string;
  href: string;
}
export interface InfoSection {
  title: string;
  body?: string[];
  points?: string[];
  /** Number the points: they are done in this order. */
  steps?: boolean;
  links?: InfoLink[];
}
export interface InfoPageContent {
  path: string;
  navLabel: string;
  schemaType: 'AboutPage' | 'ContactPage' | 'WebPage' | 'CollectionPage' | 'Article';
  seoTitle: string;
  seoDescription: string;
  h1: string;
  lead: string;
  sections: InfoSection[];
}

export const INFO_PAGES: InfoPageContent[] = [
  {
    path: '/about',
    navLabel: 'About',
    schemaType: 'AboutPage',
    seoTitle: 'About MatrixIQ and NANTA TECH LIMITED',
    seoDescription: 'MatrixIQ is a business management platform made by NANTA TECH LIMITED, a company based in Ahmedabad, India.',
    h1: 'About MatrixIQ',
    lead: `MatrixIQ is a business management platform made by ${SITE.company}, based in Ahmedabad, India.`,
    sections: [
      { title: 'What MatrixIQ does', body: [HERO.lead, CONNECTED.body] },
      {
        title: 'Who it is for',
        body: ['Businesses that sell, deliver and support projects, products or solutions, and want sales, delivery, partners and back office on one system.'],
        links: [{ label: 'Business management software for project-based businesses', href: '/business-management-software-india' }, { label: 'See all features', href: '/features' }, { label: 'See pricing', href: '/pricing' }]
      },
      {
        title: 'How your data is protected',
        points: CONTROL.items.filter((i) => ['shield', 'history', 'lock', 'stamp'].includes(i.icon)).map((i) => `${i.title}: ${i.body}`)
      },
      {
        title: 'The company',
        body: [`${SITE.company}, ${SITE.addressOneLine}.`],
        links: [{ label: 'NANTA company website', href: SITE.companyUrl }, ...SITE.profiles.map((p) => ({ label: p.label, href: p.url }))]
      }
    ]
  },
  {
    path: '/contact',
    navLabel: 'Contact',
    schemaType: 'ContactPage',
    seoTitle: 'Contact — MatrixIQ',
    seoDescription: `Contact the MatrixIQ team at NANTA TECH LIMITED: phone ${SITE.phoneDisplay}, email ${SITE.email}, office in Ahmedabad, India.`,
    h1: 'Contact us',
    lead: 'Call, write or visit. To see MatrixIQ working, request a demo.',
    sections: [
      { title: 'Phone', links: [{ label: SITE.phoneDisplay, href: SITE.phoneHref }] },
      { title: 'Email', links: [{ label: SITE.email, href: `mailto:${SITE.email}` }] },
      { title: 'Office', body: [`${SITE.company}, ${SITE.addressOneLine}.`], links: [{ label: 'Open in Google Maps', href: SITE.mapsUrl }] },
      { title: 'See a demo', body: ['Fill in the short form and our team will contact you to fix a time.'], links: [{ label: 'Request a demo', href: '/request-demo' }] },
      { title: 'Already a customer?', body: ['For your login or access, first ask the MatrixIQ administrator in your company.'], links: [{ label: 'Login', href: '/login' }] }
    ]
  },
  {
    path: '/terms',
    navLabel: 'Terms',
    schemaType: 'WebPage',
    seoTitle: 'Website terms — MatrixIQ',
    seoDescription: 'Terms for using the public MatrixIQ website, run by NANTA TECH LIMITED.',
    h1: 'Website terms',
    lead: `These terms cover the public pages of ${new URL(SITE.url).hostname}, run by ${SITE.company}.`,
    sections: [
      { title: 'What these terms cover', body: ['They cover the public website only. Use of the MatrixIQ software by a customer is governed by the agreement between that customer and us.'] },
      { title: 'Information on this website', body: ['We describe MatrixIQ as it works today, and it may change. Prices shown do not include GST unless the page says so. The price that applies to you is the one in the quotation or invoice we send you.'] },
      { title: 'Information you send us', body: ['When you request a demo or a quotation, we use the details you enter to contact you about MatrixIQ and to prepare your demo or quotation. To ask about, correct or remove those details, write to us.'], links: [{ label: SITE.email, href: `mailto:${SITE.email}` }] },
      { title: 'Website assistant', body: ['The website assistant answers automatically from the published pages and can make mistakes. Please check important details with our team, and do not enter confidential information.'] },
      { title: 'Acceptable use', body: ['Do not try to break into the website or other people’s accounts, disrupt the service, or submit false or automated requests through our forms.'] },
      { title: 'Content and names', body: [`The MatrixIQ name, logo, text and images on this website belong to ${SITE.company} or their respective owners.`] },
      { title: 'Contact', body: [`${SITE.company}, ${SITE.addressOneLine}.`], links: [{ label: 'Contact us', href: '/contact' }] }
    ]
  }
];

export function infoPage(path: '/about' | '/contact' | '/terms'): InfoPageContent {
  return INFO_PAGES.find((p) => p.path === path)!;
}
