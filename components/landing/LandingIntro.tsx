'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, BarChart3, Cpu, Handshake, Layers, Megaphone, Target, Users, Wallet, type LucideIcon } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { BRAND } from '@/lib/branding';
import styles from './landingIntro.module.css';

const IntroScene3D = dynamic(() => import('./IntroScene3D'), { ssr: false });

const DEPTS: { icon: LucideIcon; title: string; line: string }[] = [
  { icon: Target, title: 'Sales & CRM', line: 'Leads, pipeline, quotations, follow-ups' },
  { icon: Cpu, title: 'AI', line: 'Scores intent, suggests the next best action' },
  { icon: Layers, title: 'Delivery', line: 'Won deals become tracked projects & tasks' },
  { icon: Handshake, title: 'Partners', line: 'Own portal for leads, quotes and demos' },
  { icon: Users, title: 'HR', line: 'Daily reports, travel, reimbursements' },
  { icon: Wallet, title: 'Accounts', line: 'POs, payments, expenses, vouchers' },
  { icon: Megaphone, title: 'Marketing', line: 'Requests, approvals, festival campaigns' },
  { icon: BarChart3, title: 'Leadership', line: 'Live dashboards, scores and analytics' }
];

const FLOW = ['Lead', 'Quotation', 'Demo', 'Purchase order', 'Project', 'Payment'];

// Scene timings (ms from start). The 3D phase follows the scene.
const SCENES = [
  { at: 0, phase: 0 },
  { at: 3200, phase: 1 },
  { at: 6400, phase: 2 },
  { at: 11400, phase: 2 },
  { at: 16000, phase: 2 }
];
const SESSION_KEY = 'mx.intro.seen';

const fade = {
  initial: { opacity: 0, y: 24, filter: 'blur(8px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  exit: { opacity: 0, y: -18, filter: 'blur(6px)' },
  transition: { duration: 0.7, ease: [0.22, 1, 0.36, 1] as const }
};

/**
 * Full-screen cinematic intro shown before the landing page: a 3D network
 * (React Three Fiber) that goes from scattered to connected while Motion
 * tells the MatrixIQ story — problem, platform, departments, flow, CTA.
 *
 * Once per browser session, always skippable (button, Esc, or scroll), and
 * never shown to reduced-motion users. `forceOpen` replays it on demand.
 */
const AUTO_CLOSE_AFTER_LAST_MS = 5000;

export default function LandingIntro({ replayToken = 0 }: { replayToken?: number }) {
  const [open, setOpen] = useState(false);
  const [scene, setScene] = useState(0);
  const [exiting, setExiting] = useState(false);
  const timers = useRef<number[]>([]);

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const close = useCallback(() => {
    clear();
    setExiting(true);
    try {
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      /* private mode */
    }
    timers.current.push(window.setTimeout(() => {
      setOpen(false);
      setExiting(false);
    }, 1100));
  }, []);

  const start = useCallback(() => {
    clear();
    setScene(0);
    setExiting(false);
    setOpen(true);
    SCENES.forEach((s, i) => {
      if (i > 0) timers.current.push(window.setTimeout(() => setScene(i), s.at));
    });
    // Hand back to the homepage on its own once the last scene has had time to read.
    timers.current.push(window.setTimeout(() => {
      window.scrollTo({ top: 0 });
      close();
    }, SCENES[SCENES.length - 1].at + AUTO_CLOSE_AFTER_LAST_MS));
  }, [close]);

  // Plays only on request (the hero's "Watch the intro" button bumps
  // replayToken) — never automatically when the homepage loads.
  useEffect(() => {
    if (replayToken > 0) start();
    return clear;
  }, [replayToken, start]);

  // Lock page scroll while open; Esc / wheel skips.
  useEffect(() => {
    if (!open) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => {
      document.documentElement.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  // GSAP: the overlay's own exit — a quick zoom/fade as the camera dives in.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!exiting || !rootRef.current) return;
    let cancelled = false;
    (async () => {
      const { gsap } = await import('gsap');
      if (cancelled || !rootRef.current) return;
      gsap.to(rootRef.current.querySelector('[data-intro-copy]'), { scale: 1.15, opacity: 0, duration: 0.6, ease: 'power2.in' });
      gsap.to(rootRef.current, { opacity: 0, duration: 0.5, delay: 0.55, ease: 'power1.out' });
    })();
    return () => {
      cancelled = true;
    };
  }, [exiting]);

  if (!open) return null;
  const phase = exiting ? 3 : SCENES[scene].phase;

  return (
    <div ref={rootRef} className={styles.overlay} role="dialog" aria-modal="true" aria-label={`${BRAND.appName} introduction`}>
      <div className={styles.canvas} aria-hidden>
        <IntroScene3D phase={phase} nodeCount={DEPTS.length} />
      </div>
      <div className={styles.vignette} aria-hidden />

      <div className={styles.topBar}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={BRAND.iconMark} alt="" width={28} height={28} className={styles.topMark} />
        <div className={styles.dots} aria-hidden>
          {SCENES.map((_, i) => (
            <span key={i} className={i <= scene ? styles.dotOn : styles.dot} />
          ))}
        </div>
        <button type="button" className={styles.skip} onClick={close}>
          Skip intro
        </button>
      </div>

      <div className={styles.copy} data-intro-copy>
        <AnimatePresence mode="wait">
          {scene === 0 && (
            <motion.div key="s0" className={styles.scene} {...fade}>
              <div className={styles.chaosRow}>
                {['Spreadsheets', 'WhatsApp chats', 'Email threads', 'Sticky notes', 'Missed follow-ups'].map((w, i) => (
                  <motion.span key={w} className={styles.chaosChip} initial={{ opacity: 0, y: 10, rotate: i % 2 ? 4 : -4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.18 }}>
                    {w}
                  </motion.span>
                ))}
              </div>
              <h2 className={styles.title}>Your business runs on <em>scattered</em> tools.</h2>
              <p className={styles.lead}>Leads get lost. Approvals wait. Nobody sees the whole picture.</p>
            </motion.div>
          )}

          {scene === 1 && (
            <motion.div key="s1" className={styles.scene} {...fade}>
              <motion.img
                src={BRAND.logoWeb}
                alt={BRAND.appName}
                className={styles.logo}
                initial={{ opacity: 0, scale: 0.85, filter: 'blur(12px) brightness(3)' }}
                animate={{ opacity: 1, scale: 1, filter: 'blur(0px) brightness(1)' }}
                transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
              />
              <p className={styles.lead}>One AI-powered platform that pulls every team, task and rupee into a single living system.</p>
            </motion.div>
          )}

          {scene === 2 && (
            <motion.div key="s2" className={styles.scene} {...fade}>
              <h2 className={styles.title}>Every department. <em>Connected.</em></h2>
              <div className={styles.deptGrid}>
                {DEPTS.map((d, i) => {
                  const Icon = d.icon;
                  return (
                    <motion.div
                      key={d.title}
                      className={styles.dept}
                      initial={{ opacity: 0, y: 18, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ delay: 0.2 + i * 0.12, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <span className={styles.deptIcon}><Icon size={18} /></span>
                      <span>
                        <b>{d.title}</b>
                        <small>{d.line}</small>
                      </span>
                    </motion.div>
                  );
                })}
              </div>
            </motion.div>
          )}

          {scene === 3 && (
            <motion.div key="s3" className={styles.scene} {...fade}>
              <h2 className={styles.title}>From first lead to <em>final payment</em> — on its own.</h2>
              <div className={styles.flow}>
                {FLOW.map((f, i) => (
                  <motion.div key={f} className={styles.flowStep} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + i * 0.28 }}>
                    <span className={styles.flowNum}>{i + 1}</span>
                    {f}
                    {i < FLOW.length - 1 && <ArrowRight size={16} className={styles.flowArrow} aria-hidden />}
                  </motion.div>
                ))}
              </div>
              <div className={styles.stats}>
                {[
                  ['40+', 'connected modules'],
                  ['1', 'source of truth'],
                  ['5', 'platforms — web, Android, iOS, Windows, macOS']
                ].map(([v, l], i) => (
                  <motion.div key={l} className={styles.stat} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2 + i * 0.2 }}>
                    <b>{v}</b>
                    <span>{l}</span>
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}

          {scene === 4 && (
            <motion.div key="s4" className={styles.scene} {...fade}>
              <h2 className={styles.title}>Every process, <em>connected.</em></h2>
              <p className={styles.lead}>Built by NANTA TECH LIMITED for teams that want to stop chasing and start running.</p>
              <div className={styles.ctas}>
                <button type="button" className={styles.primary} onClick={close}>
                  Explore {BRAND.appName} <ArrowRight size={18} />
                </button>
                <Link href="/login" className={styles.ghost}>Login</Link>
                <Link href="/request-demo" className={styles.ghost}>Request a demo</Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
