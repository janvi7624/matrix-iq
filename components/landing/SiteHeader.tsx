'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Menu, X } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { BRAND } from '@/lib/branding';
import { SITE_NAV } from '@/lib/landingContent';
import base from './landing.module.css';

const MORE = [
  { label: 'Resources', href: '/resources' },
  { label: 'About', href: '/about' },
  { label: 'Contact', href: '/contact' }
];

// The one header every public (pre-login) page shares. On narrow screens the
// links move into a menu. The home page passes `onSection`, so its own
// sections scroll into view instead of loading the page again.
export default function SiteHeader({
  current,
  transparent = false,
  active,
  onSection
}: {
  current?: 'pricing' | 'login' | 'request-demo' | 'features';
  transparent?: boolean;
  /** Home page: the section on screen now. */
  active?: string;
  onSection?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const pick = (id?: string) => (e: MouseEvent) => {
    setOpen(false);
    if (!id || !onSection) return;
    e.preventDefault();
    onSection(id);
  };
  const links = SITE_NAV.map((l) => {
    const here = l.href === `/${current}`;
    return (
      <Link key={l.label} href={l.href} onClick={pick(l.id)} className={here ? base.navCurrent : l.id && l.id === active ? base.navActive : undefined} aria-current={here ? 'page' : undefined}>
        {l.label}
      </Link>
    );
  });

  return (
    <header ref={header} className={`${base.header} ${transparent && !open ? '' : base.headerScrolled}`}>
      <Link href="/" onClick={pick('top')} className={base.brand} aria-label={`${BRAND.appName} home`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={BRAND.iconMark} alt="" width={30} height={30} />
        <span>Matrix<b>IQ</b></span>
      </Link>
      <nav className={base.nav} aria-label="Main">{links}</nav>
      <div className={base.headerCtas}>
        <Link href="/login" className={base.ghostBtn} aria-current={current === 'login' ? 'page' : undefined}>Login</Link>
        <Link href="/request-demo" className={base.primaryBtn} aria-current={current === 'request-demo' ? 'page' : undefined}>Request a demo</Link>
        <button ref={button} type="button" className={base.menuBtn} aria-expanded={open} aria-controls="site-menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
          {open ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
        </button>
      </div>
      {open && (
        <nav id="site-menu" className={base.menu} aria-label="Menu">
          {links}
          {MORE.map((l) => <Link key={l.href} href={l.href} onClick={pick()}>{l.label}</Link>)}
          <Link href="/login" onClick={pick()} className={base.menuLogin} aria-current={current === 'login' ? 'page' : undefined}>Login</Link>
        </nav>
      )}
    </header>
  );
}
