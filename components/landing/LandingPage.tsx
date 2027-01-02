'use client';

import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { SceneRig } from './IntroScene3D';
import { publicScene, usePublicScene } from './publicScene';
import Link from '@/components/ui/AppLink';
import {
  ArrowRight,
  BarChart3,
  Blocks,
  Bot,
  CalendarCheck,
  Check,
  Factory,
  FileText,
  Handshake,
  History,
  Layers,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Monitor,
  Phone,
  Server,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Stamp,
  Target,
  Users,
  type LucideIcon
} from 'lucide-react';
import { BRAND } from '@/lib/branding';
import { AUDIENCE, CATEGORY_LINK, CONNECTED, CONTROL, DEPARTMENTS, FINAL_CTA, FLOW, HERO, HOME_FAQ, MODULES, PRICING_TEASER, PRODUCT, SITE, SITE_NAV } from '@/lib/landingContent';
import styles from './landing.module.css';
import pricing from './pricing.module.css';
import ModuleExplorer from './ModuleExplorer';
import ProductTour from './ProductTour';
import PublicChat from './PublicChat';
import SiteHeader from './SiteHeader';
import WebMcpTools from './WebMcpTools';
import { AnimatePresence, motion } from 'motion/react';

// Index of the last pill on the first row of the hero's department cloud.
// Only used in the stacked fallback below 900px — see HERO_DEPT_POSITIONS.
const HERO_DEPT_BREAK = Math.floor(DEPARTMENTS.length / 2) - 1;

// Where each department bubble sits around the hero orb, in % of the square
// hero visual. A deliberately uneven ring rather than evenly spaced points,
// so it reads as something floating around the animation instead of a dial.
// Mirrors components/auth/MatrixLoginVisual.tsx's NODE_POSITIONS (the same
// eight departments orbiting the same mark) and is keyed by department key
// for the same reason: renaming a label must not move a bubble.
//
// x is kept inside 12-88 on purpose. The widest label ("Leadership") is
// about half the gap to the edge at 12%, so the ring cannot push a bubble
// past the hero column and give the PAGE a horizontal scrollbar — which the
// 360/768/1280/1920 overflow tests would (rightly) fail on.
const HERO_DEPT_POSITIONS: Record<(typeof DEPARTMENTS)[number]['key'], { x: number; y: number }> = {
  sales: { x: 14, y: 24 },
  ai: { x: 46, y: 9 },
  tech: { x: 80, y: 18 },
  partners: { x: 88, y: 46 },
  hr: { x: 80, y: 76 },
  accounts: { x: 48, y: 92 },
  marketing: { x: 18, y: 80 },
  leaders: { x: 12, y: 52 }
};

// Where the shared 3D network sits in each part of the story.
const RIG_HERO = { x: 3.9, y: 0, scale: 1, burst: 0 };
const RIG_HERO_MOBILE = { x: 0, y: -2.6, scale: 0.85, burst: 0 };
const RIG_CONNECTED = { x: 0, y: 0, scale: 1.25, burst: 1 };
const RIG_MODULES = { x: -7.4, y: -0.6, scale: 0.6, burst: 0.35 };

type Key = { at: number; rig: SceneRig; op: number };
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The story path: scroll position → where the network is and how visible. */
function storyKeys(vh: number): Key[] | null {
  const top = (id: string) => {
    const el = document.getElementById(id);
    return el ? el.getBoundingClientRect().top + window.scrollY : null;
  };
  const c = top('connected'), m = top('modules'), ct = top('control'), p = top('pricing'), d = top('demo');
  if ([c, m, ct, p, d].some((v) => v === null)) return null;
  // Where the story ENDS — the bottom of the final CTA, i.e. the top of the
  // footer. Needed because the scene layer is position:fixed now
  // (publicScene.module.css) rather than sticky inside the story: without a
  // closing key it holds the last one forever, so the network sat behind the
  // footer and followed the reader off the end of the page.
  const demoEl = document.getElementById('demo');
  const dEnd = demoEl ? demoEl.getBoundingClientRect().top + window.scrollY + demoEl.offsetHeight : null;
  // The fade has to FINISH inside the scroll the page actually has. The CTA
  // is about one screen tall and the footer is short, so the last reachable
  // scroll position sits well above the CTA's own bottom: keying the fade to
  // that bottom left the network stranded at 0.66 on desktop, visible behind
  // the footer with no scroll left to finish it off. Clamping to maxScroll is
  // what makes "gone by the end of the page" true at any page height.
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);
  const fadeEnd = Math.min((dEnd ?? d!) - vh * 0.1, maxScroll - vh * 0.02);
  const fadeStart = Math.max(d!, fadeEnd - vh * 0.45);
  const keys: Key[] = [
    { at: 0, rig: RIG_HERO, op: 1 },
    { at: c! - vh, rig: RIG_HERO, op: 1 },
    { at: c! - vh * 0.15, rig: RIG_CONNECTED, op: 0.6 },
    { at: m! - vh, rig: RIG_CONNECTED, op: 0.6 },
    { at: m! - vh * 0.2, rig: RIG_MODULES, op: 0.38 },
    // Second half mirrors the first in reverse: How it flows = Modules
    // (left), Control = Connected (centre, burst), pricing to final CTA = Hero (right).
    { at: ct! - vh, rig: RIG_MODULES, op: 0.38 },
    { at: ct! - vh * 0.15, rig: RIG_CONNECTED, op: 0.6 },
    { at: p! - vh, rig: RIG_CONNECTED, op: 0.6 },
    // Right, beside the pricing text and the questions, and on to the CTA.
    { at: p! - vh * 0.15, rig: RIG_HERO, op: 1 },
    { at: d! - vh * 0.15, rig: RIG_HERO, op: 1 },
    // Hold it at full strength across the CTA — that section is where the
    // network is meant to be, closing the story where it opened — then fade
    // out so it is gone by the time the footer lands. It parks rather than
    // drifting: the rig stays RIG_HERO throughout, so the ball settles
    // instead of still gliding as it goes.
    { at: fadeStart, rig: RIG_HERO, op: 1 },
    { at: fadeEnd, rig: RIG_HERO, op: 0 }
  ];
  // Short sections (shorter than the screen) can put a later key before an
  // earlier one; keep the path strictly forward so it never jumps.
  for (let i = 1; i < keys.length; i++) keys[i] = { ...keys[i], at: Math.max(keys[i].at, keys[i - 1].at + 1) };
  return keys;
}

const ICONS: Record<string, LucideIcon> = {
  target: Target,
  sparkles: Sparkles,
  file: FileText,
  handshake: Handshake,
  layers: Layers,
  calendar: CalendarCheck,
  users: Users,
  chart: BarChart3,
  shield: ShieldCheck,
  history: History,
  lock: Lock,
  stamp: Stamp,
  blocks: Blocks,
  phone: Smartphone,
  monitor: Monitor,
  robot: Bot,
  factory: Factory,
  server: Server
};

const CHAOS_POS = [
  { x: 8, y: 14, r: -8 },
  { x: 70, y: 8, r: 6 },
  { x: 82, y: 58, r: -5 },
  { x: 4, y: 66, r: 7 },
  { x: 40, y: 86, r: -4 },
  { x: 60, y: 34, r: 9 }
];

export default function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState('top');
  const [progress, setProgress] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  // Hero 3D: 0 scattered → 1 converging → 2 connected, driven by scroll.
  const [heroPhase, setHeroPhase] = useState(0);
  // Bubbles leave BEFORE the hero pin releases, so they dissolve as the next
  // section arrives rather than sliding away with the layout. Separate from
  // heroPhase because that value is also the 3D scene's input and only
  // understands 0/1/2 — widening it to a fourth phase would reach into
  // IntroScene3D for a purely decorative concern.
  const [deptsOut, setDeptsOut] = useState(false);
  // The shared public-page 3D layer (root layout) — this page drives it.
  usePublicScene('home');
  const rig = useRef<SceneRig>(publicScene.rig);
  useEffect(() => {
    publicScene.setPhase(heroPhase);
  }, [heroPhase]);

  // Scroll progress, header state and the menu item of the section on screen.
  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? window.scrollY / max : 0);
      setScrolled(window.scrollY > 24);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => setActive((now) => (e.isIntersecting ? e.target.id : now === e.target.id ? '' : now))),
      { rootMargin: '-45% 0px -50% 0px' }
    );
    SITE_NAV.forEach((l) => {
      const el = l.id && document.getElementById(l.id);
      if (el) io.observe(el);
    });
    return () => {
      window.removeEventListener('scroll', onScroll);
      io.disconnect();
    };
  }, []);

  // GSAP scenes — loaded lazily so the app bundle never carries it, and
  // skipped entirely for reduced motion (the static layout is the final state).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.dataset.static = 'true';
      setHeroPhase(2);
      return;
    }
    let ctx: { revert: () => void } | undefined;
    let cancelled = false;
    (async () => {
      const { gsap } = await import('gsap');
      const { ScrollTrigger } = await import('gsap/ScrollTrigger');
      if (cancelled) return;
      gsap.registerPlugin(ScrollTrigger);
      ctx = gsap.context(() => {
        const mm = gsap.matchMedia();

        // Hero: scattered tools collapse into the connected network.
        mm.add('(min-width: 900px)', () => {
          const tl = gsap.timeline({
            scrollTrigger: {
              trigger: '[data-hero]',
              start: 'top top',
              end: '+=120%',
              scrub: 0.6,
              pin: true,
              anticipatePin: 1,
              onUpdate: (st) => {
                setHeroPhase(st.progress < 0.22 ? 0 : st.progress < 0.5 ? 1 : 2);
                setDeptsOut(st.progress > 0.82);
              }
            }
          });
          tl.to('[data-chaos]', { left: '50%', top: '50%', xPercent: -50, yPercent: -50, rotate: 0, scale: 0.3, opacity: 0, stagger: 0.04, ease: 'power2.in' }, 0)
            .to('[data-hero-hint]', { opacity: 0 }, 0)
            // Keeps the pin's length so the 3D has scroll room to connect.
            .to({}, { duration: 0.6 }, 0.4);
          return () => tl.kill();
        });
        mm.add('(max-width: 899px)', () => {
          gsap.set('[data-chaos]', { opacity: 0 });
          // No pin on small screens: connect on a short timer instead.
          const a = window.setTimeout(() => setHeroPhase(1), 500);
          const b = window.setTimeout(() => setHeroPhase(2), 1600);
          return () => {
            window.clearTimeout(a);
            window.clearTimeout(b);
          };
        });

        // Section reveals.
        ScrollTrigger.batch('[data-reveal]', {
          start: 'top 88%',
          once: true,
          onEnter: (els) => gsap.fromTo(els, { y: 32, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, stagger: 0.08, ease: 'power3.out' })
        });

        // Flow: the progress line fills as the steps pass.
        gsap.fromTo('[data-flow-fill]', { scaleX: 0 }, {
          scaleX: 1,
          ease: 'none',
          transformOrigin: 'left center',
          scrollTrigger: { trigger: '[data-flow]', start: 'top 70%', end: 'bottom 60%', scrub: true }
        });
      }, root);
      root.dataset.motion = 'true';
      // Opened at a section (/#modules from another page): pinning the hero has
      // just made the page longer, so go to where the section is now.
      const target = window.location.hash && document.getElementById(window.location.hash.slice(1));
      if (target) window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY, behavior: 'instant' });
    })();
    return () => {
      cancelled = true;
      ctx?.revert();
    };
  }, []);

  // One 3D network carried down the whole page: right → centre → left over
  // Hero / Connected / Modules, then mirrored back: left (How it flows),
  // centre (Control), right (pricing to the final call to action). Recomputed from live section positions every
  // scroll frame, so scrolling back rewinds it and menu jumps land right.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      Object.assign(rig.current, RIG_HERO);
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      const keys = storyKeys(vh);
      if (!keys) return;
      const mobile = window.innerWidth < 900;
      const y = window.scrollY;
      const i = keys.findIndex((k) => k.at > y);
      let from: Key, to: Key, t: number;
      if (i === -1) {
        from = to = keys[keys.length - 1];
        t = 1;
      } else if (i === 0) {
        from = to = keys[0];
        t = 0;
      } else {
        from = keys[i - 1];
        to = keys[i];
        t = smooth(Math.min(1, Math.max(0, (y - from.at) / Math.max(1, to.at - from.at))));
      }
      const lerp = (p: number, q: number) => p + (q - p) * t;
      const r = rig.current;
      const base = { x: lerp(from.rig.x, to.rig.x), y: lerp(from.rig.y, to.rig.y), scale: lerp(from.rig.scale, to.rig.scale), burst: lerp(from.rig.burst, to.rig.burst) };
      if (mobile) {
        // Narrow screens: keep it centred and quieter so text always wins.
        r.x = base.x * 0.25;
        r.y = i <= 1 && y < keys[1].at ? RIG_HERO_MOBILE.y : base.y * 0.5;
        r.scale = base.scale * 0.8;
      } else {
        r.x = base.x;
        r.y = base.y;
        r.scale = base.scale;
      }
      r.burst = base.burst;
      publicScene.setOpacity(lerp(from.op, to.op) * (mobile ? 0.55 : 1));
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  const go = (id: string) => {
    // Home scrolls the window to 0. scrollIntoView on the hero stops early:
    // while GSAP pins it the section is fixed on screen, so the browser thinks
    // it is already in view and halts at the end of the pin — skipping the
    // whole scattered → connected scene.
    if (id === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    // Same reason: measure from the document, not the (possibly pinned) box.
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY, behavior: 'smooth' });
  };

  return (
    <div ref={rootRef} className={styles.page}>
      <a href="#main" className={styles.skip}>Skip to content</a>
      <div className={styles.progress} style={{ transform: `scaleX(${progress})` }} aria-hidden />

      <SiteHeader transparent={!scrolled} active={active} onSection={go} />

      <main id="main" tabIndex={-1}>
        <div className={styles.story}>
        {/* 1 — Hero */}
        <section id="top" data-hero className={styles.hero} aria-labelledby="hero-title">
          <div className={styles.glowA} aria-hidden />
          <div className={styles.glowB} aria-hidden />
          <div className={styles.grid} aria-hidden />
          <div className={styles.heroInner}>
            <div className={styles.heroCopy}>
              <span className={styles.badge}><Sparkles size={14} /> {HERO.badge}</span>
              <h1 id="hero-title" className={styles.heroTitle}>
                {HERO.title[0]}<br /><span>{HERO.title[1]}</span>
              </h1>
              <p className={styles.heroLead}><strong>{HERO.category}</strong> {HERO.lead}</p>
              <div className={styles.heroCtas}>
                <Link href="/request-demo" className={styles.primaryBtnLg}>Request a demo <ArrowRight size={18} /></Link>
                <Link href="/pricing" className={styles.ghostBtnLg}>See pricing</Link>
              </div>
              <p className={styles.byline}>by {SITE.company}</p>
            </div>

            <div className={styles.heroVisual} aria-hidden>
              <AnimatePresence>
                {heroPhase >= 2 && !deptsOut && (
                  <motion.ul className={styles.heroDepts} initial="hidden" animate="show" exit="hidden" variants={{ show: { transition: { staggerChildren: 0.06 } } }}>
                    {DEPARTMENTS.map((d, i) => (
                      <Fragment key={d.key}>
                        {/* The <li> owns POSITION only and the <span> owns the
                            pill and its entrance. Three separate transforms
                            would otherwise collide on one element: the ring's
                            translate(-50%,-50%), the idle float, and Motion's
                            own scale/opacity — and Motion wins, which would
                            knock every bubble off its anchor point. */}
                        <li className={styles.deptNode} style={{ '--bx': `${HERO_DEPT_POSITIONS[d.key].x}%`, '--by': `${HERO_DEPT_POSITIONS[d.key].y}%`, '--bdelay': `${i * 0.37}s` } as CSSProperties}>
                          <motion.span
                            className={styles.deptPill}
                            variants={{ hidden: { opacity: 0, scale: 0.5 }, show: { opacity: 1, scale: 1 } }}
                            transition={{ type: 'spring', stiffness: 320, damping: 18 }}
                          >
                            {d.label}
                          </motion.span>
                        </li>
                        {/* Forced row break at the halfway point. Left to wrap
                            on its own, flex fills greedily: seven of these
                            eight pills fit one row and the last dropped onto a
                            row by itself, centred under the others, which read
                            as a layout bug rather than a design. A zero-height
                            full-width item splits them into two EQUAL rows
                            whatever the labels happen to measure, and keeps
                            the natural pill spacing a width cap would not.
                            Derived from the list length, so editing
                            DEPARTMENTS cannot reintroduce the orphan. */}
                        {i === HERO_DEPT_BREAK && <li className={styles.heroDeptsBreak} />}
                      </Fragment>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
              {HERO.chaos.map((c, i) => (
                <span
                  key={c}
                  data-chaos
                  className={styles.chaos}
                  style={{ left: `${CHAOS_POS[i].x}%`, top: `${CHAOS_POS[i].y}%`, transform: `rotate(${CHAOS_POS[i].r}deg)` }}
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
          <span data-hero-hint className={styles.scrollHint}>Scroll to connect</span>
        </section>

        {/* 2 — Connected */}
        <section id="connected" className={`${styles.section} ${styles.sectionLight}`}>
          <div className={styles.container}>
            <div className={styles.split}>
              <div data-reveal>
                <span className={styles.eyebrow}>{CONNECTED.eyebrow}</span>
                <h2 className={styles.h2}>{CONNECTED.title}</h2>
                <p className={styles.body}>{CONNECTED.body}</p>
              </div>
              <div className={styles.stats}>
                {/* Featured stat: the module count, with a sample of the
                    modules floating as bubbles. */}
                <div data-reveal className={styles.statHero}>
                  <div className={styles.statHeroHead}>
                    <strong>{CONNECTED.stats[0].value}</strong>
                    <span>{CONNECTED.stats[0].label}</span>
                  </div>
                  <ul className={styles.bubbles} aria-label="Some of the connected modules">
                    {CONNECTED.modules.map((m, i) => (
                      <li
                        key={m}
                        className={i % 5 === 0 ? styles.bubbleHot : undefined}
                        style={{ '--i': i } as React.CSSProperties}
                      >
                        {m}
                      </li>
                    ))}
                    <li className={styles.bubbleMore}>{CONNECTED.modulesMore}</li>
                  </ul>
                </div>
                <div className={styles.statRow}>
                  {CONNECTED.stats.slice(1).map((s) => (
                    <div key={s.label} data-reveal className={styles.stat}>
                      <strong>{s.value}</strong>
                      <span>{s.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3 — Product screens */}
        <section id="product" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHead} data-reveal>
              <span className={styles.eyebrow}>{PRODUCT.eyebrow}</span>
              <h2 className={styles.h2}>{PRODUCT.title}</h2>
              <p className={styles.body}>{PRODUCT.body}</p>
            </div>
            <div data-reveal><ProductTour /></div>
          </div>
        </section>

        {/* 4 — Modules */}
        <section id="modules" className={`${styles.section} ${styles.sectionLight}`}>
          <div className={styles.container}>
            <div className={styles.sectionHead} data-reveal>
              <span className={styles.eyebrow}>Modules</span>
              <h2 className={styles.h2}>Everything your business runs on.</h2>
            </div>
            <div data-reveal>
              <ModuleExplorer modules={MODULES} icons={ICONS} fallback={Sparkles} />
            </div>
          </div>
        </section>

        {/* 5 — Flow */}
        <section id="flow" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHead} data-reveal>
              <span className={styles.eyebrow}>{FLOW.eyebrow}</span>
              <h2 className={styles.h2}>{FLOW.title}</h2>
              <p className={styles.body}>{FLOW.body}</p>
            </div>
            <div className={styles.flow} data-flow>
              <div className={styles.flowTrack} aria-hidden><div data-flow-fill className={styles.flowFill} /></div>
              <ol className={styles.flowSteps}>
                {FLOW.steps.map((s, i) => (
                  <li key={s.title} data-reveal className={styles.flowStep}>
                    <span className={styles.flowNum}>{i + 1}</span>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* 6 — Control */}
        <section id="control" className={`${styles.section} ${styles.sectionLight}`}>
          <div className={styles.container}>
            <div className={styles.sectionHead} data-reveal>
              <span className={styles.eyebrow}>{CONTROL.eyebrow}</span>
              <h2 className={styles.h2}>{CONTROL.title}</h2>
            </div>
            <div className={styles.controlGrid}>
              {CONTROL.items.map((c) => {
                const Icon = ICONS[c.icon] ?? ShieldCheck;
                return (
                  <div key={c.title} data-reveal className={styles.control}>
                    <Icon size={20} />
                    <div>
                      <h3>{c.title}</h3>
                      <p>{c.body}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 7 — Who it is for */}
        <section id="who" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHead} data-reveal>
              <span className={styles.eyebrow}>{AUDIENCE.eyebrow}</span>
              <h2 className={styles.h2}>{AUDIENCE.title}</h2>
            </div>
            <div className={styles.whoGrid}>
              {AUDIENCE.items.map((a) => {
                const Icon = ICONS[a.icon] ?? Blocks;
                return (
                  <div key={a.title} data-reveal className={styles.who}>
                    <Icon size={22} aria-hidden />
                    <h3>{a.title}</h3>
                    <p>{a.body}</p>
                  </div>
                );
              })}
            </div>
            <p style={{ margin: '20px 0 0' }}><Link href={CATEGORY_LINK.href} className={styles.ghostBtnLg} style={{ height: 'auto', minHeight: 48, paddingBlock: 10, fontSize: 15, whiteSpace: 'normal' }}>{CATEGORY_LINK.label}</Link></p>
          </div>
        </section>

        {/* 8 — Pricing */}
        <section id="pricing" className={`${styles.section} ${styles.sectionLight}`}>
          <div className={styles.container}>
            <div className={styles.beside} data-reveal>
              <span className={styles.eyebrow}>{PRICING_TEASER.eyebrow}</span>
              <h2 className={styles.h2}>{PRICING_TEASER.title}</h2>
              <p className={styles.body}>{PRICING_TEASER.body}</p>
              <ul className={styles.ticks}>
                {PRICING_TEASER.points.map((p) => <li key={p}><Check size={18} aria-hidden /> {p}</li>)}
              </ul>
              <Link href="/pricing" className={styles.primaryBtnLg}>{PRICING_TEASER.primary} <ArrowRight size={18} /></Link>
            </div>
          </div>
        </section>

        {/* 9 — Questions */}
        <section id="faq" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.beside}>
              <h2 className={styles.h2} data-reveal>Common questions</h2>
              <div className={pricing.faq} data-reveal>
                {HOME_FAQ.map((item) => (
                  <details key={item.q} className={pricing.faqItem}>
                    <summary>{item.q}</summary>
                    <p>{item.a}</p>
                  </details>
                ))}
              </div>
              <div className={styles.ask} data-reveal>
                <span>Something else?</span>
                <a href={SITE.whatsappUrl} target="_blank" rel="noopener noreferrer" className={styles.ghostBtnLg}><MessageCircle size={18} aria-hidden /> Chat on WhatsApp</a>
                <a href={SITE.phoneHref} className={styles.textLink}>Call {SITE.phoneDisplay}</a>
              </div>
            </div>
          </div>
        </section>

        {/* 10 — Final CTA */}
        <section id="demo" className={styles.cta}>
          <div className={styles.glowA} aria-hidden />
          {/* Same split as the hero: copy on the left, the 3D network
              settles back into its opening spot on the right (RIG_HERO). */}
          <div className={styles.heroInner}>
            <div className={styles.ctaCopy} data-reveal>
              <h2 className={styles.ctaTitle}>{FINAL_CTA.title}</h2>
              <p className={styles.ctaBody}>{FINAL_CTA.body}</p>
              <div className={styles.heroCtas}>
                <Link href="/request-demo" className={styles.primaryBtnLg}>{FINAL_CTA.primary} <ArrowRight size={18} /></Link>
                <Link href="/login" className={styles.ghostBtnLg}>{FINAL_CTA.secondary}</Link>
              </div>
            </div>
            <div className={styles.heroVisual} aria-hidden />
          </div>
        </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}

export function SiteFooter() {
  return (
    <>
    <footer className={styles.footer}>
      <div className={`${styles.container} ${styles.footerGrid}`}>
        <div>
          <div className={styles.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={BRAND.iconMark} alt="" width={28} height={28} />
            <span>Matrix<b>IQ</b></span>
          </div>
          <p className={styles.footerTag}>{BRAND.tagline}</p>
          <p className={styles.footerSmall}>A product of {SITE.company}</p>
        </div>
        <div>
          <h4>Contact</h4>
          <a href={SITE.phoneHref}><Phone size={15} /> {SITE.phoneDisplay}</a>
          <a href={SITE.whatsappUrl} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} /> WhatsApp</a>
          <a href={`mailto:${SITE.email}`}><Mail size={15} /> {SITE.email}</a>
          <a href={SITE.mapsUrl} target="_blank" rel="noopener noreferrer" className={styles.address}>
            <MapPin size={15} />
            <span>{SITE.addressLines.map((l) => <span key={l}>{l}<br /></span>)}</span>
          </a>
        </div>
        <div>
          <h4>Product</h4>
          <Link href="/features">Features</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/business-management-software-india">Business management software</Link>
          <Link href="/request-demo">Request a demo</Link>
          <Link href="/login">Login</Link>
        </div>
        <div>
          <h4>Company</h4>
          <Link href="/about">About</Link>
          <Link href="/resources">Resources</Link>
          <Link href="/contact">Contact</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
        </div>
      </div>
      <div className={`${styles.container} ${styles.copyright}`}>© {new Date().getFullYear()} {SITE.company}. All rights reserved.</div>
    </footer>
    {/* Beside the footer, not in it: the footer sits below the page header. */}
    <PublicChat />
    <WebMcpTools />
    </>
  );
}
