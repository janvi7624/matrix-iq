import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Geist, Geist_Mono } from "next/font/google";
import { BRAND } from "@/lib/branding";
import AppProviders from "@/components/ui/AppProviders";
import PublicSceneLayer from "@/components/landing/PublicSceneLayer";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// preload:false because this face is referenced by exactly one rule in the
// whole product — the `@username` line in the employee directory
// (components/employeeDirectory.module.css .personSub) — yet declaring it on
// <html> made Next preload its 22.6KB woff2 on EVERY page, including the
// login screen, which renders no monospace character at all. With preloading
// off the variable still resolves and the font is still fetched on the one
// screen that actually paints with it; every other page stops paying for it.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL('https://matrix-iq.nantatech.com'),
  title: {
    default: `${BRAND.appName} — ${BRAND.tagline}`,
    template: `%s — ${BRAND.appName}`,
  },
  description: BRAND.description,
  applicationName: BRAND.appName,
  // iPhone ignores the manifest icon; it uses this one for Add to Home Screen.
  icons: { icon: BRAND.favicon, apple: '/apple-touch-icon.png' },
  openGraph: {
    title: BRAND.appName,
    description: BRAND.description,
    siteName: BRAND.appName,
    type: "website",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: BRAND.appName,
    description: BRAND.description,
  },
  // Private by default: every signed-in page inherits noindex. The public
  // marketing pages ('/', '/pricing', '/request-demo') opt back in with
  // lib/seo.ts's INDEXABLE.
  robots: { index: false, follow: false },
  // Search Console / Bing Webmaster ownership tokens — set in the deployment
  // env; nothing is emitted while they are unset.
  verification: {
    ...(process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : {}),
    ...(process.env.BING_SITE_VERIFICATION ? { other: { "msvalidate.01": process.env.BING_SITE_VERIFICATION } } : {}),
  },
};

export const viewport: Viewport = {
  themeColor: BRAND.themeColor,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Deliberately not setting maximumScale/userScalable — locking pinch-zoom
  // fails WCAG 1.4.4 and isn't needed to fix any layout issue here.
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // With CSP_SCRIPT_NONCE on, every page must render per request so it can
  // carry that request's nonce: a static page's scripts would have none and
  // be blocked (lib/security/contentSecurityPolicy.js). Fixed at build time.
  if (process.env.MX_CSP_SCRIPT_NONCE === 'on') await connection();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <AppProviders>
          {/* Shared 3D background for public pages — inert until one claims it. */}
          <PublicSceneLayer />
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
