'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bot,
  CheckCircle2,
  ClipboardList,
  FileText,
  IndianRupee,
  ListChecks,
  Megaphone,
  Send,
  Sparkles,
  TrendingUp,
  Users
} from 'lucide-react';
import { BRAND } from '@/lib/branding';
import styles from './loginShowcase.module.css';

// The login hero: a live "glimpse" of the product instead of decoration.
// A mock app window cycles through the real modules (Sales pipeline →
// Quotations → TMS tasks → Marketing requests → AI daily report), each scene
// animating in. Everything is illustrative sample data, fixed in code — no
// Math.random()/Date.now() in render, so server and client HTML match.

const SCENES = [
  { key: 'sales', label: 'Sales', icon: TrendingUp, title: 'Leads become projects.', sub: 'Capture, call, qualify and track every lead through one pipeline.' },
  { key: 'quote', label: 'Quotations', icon: FileText, title: 'Quotations in minutes.', sub: 'Pick products, apply margins and send a branded quote — totals always right.' },
  { key: 'tms', label: 'Tasks', icon: ListChecks, title: 'Delivery, on track.', sub: 'Projects, tasks, BOM and procurement move together with live progress.' },
  { key: 'marketing', label: 'Marketing', icon: Megaphone, title: 'Requests, delivered.', sub: 'Raise a request, follow every step, approve the final files.' },
  { key: 'ai', label: 'AI Reports', icon: Bot, title: 'Your day, summarised.', sub: 'Daily reports and AI insights that tell managers what needs attention.' }
] as const;

const SCENE_MS = 2000;
// A module someone CLICKED stays up a little longer, then auto-rotation
// carries on at the normal speed.
const MANUAL_SCENE_MS = 3500;

/** Counts from 0 to `to` once the scene is shown. */
function useCountUp(to: number, active: boolean, ms = 1100) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!active) { setV(0); return; }
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setV(to); return; }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setV(Math.round(to * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, active, ms]);
  return v;
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

function SalesScene({ on }: { on: boolean }) {
  const leads = useCountUp(1269, on);
  const projects = useCountUp(175, on);
  const stages = [
    { name: 'New', n: 42, w: 92 },
    { name: 'Qualified', n: 28, w: 70 },
    { name: 'Quoted', n: 19, w: 52 },
    { name: 'Won', n: 11, w: 34 }
  ];
  return (
    <div className={styles.scene}>
      <div className={styles.kpis}>
        <div className={styles.kpi}><Users size={14} /><strong>{leads.toLocaleString('en-IN')}</strong><span>Leads</span></div>
        <div className={styles.kpi}><BarChart3 size={14} /><strong>{projects}</strong><span>Active projects</span></div>
        <div className={`${styles.kpi} ${styles.kpiGood}`}><TrendingUp size={14} /><strong>+18%</strong><span>This month</span></div>
      </div>
      <div className={styles.funnel}>
        {stages.map((s, i) => (
          <div key={s.name} className={styles.funnelRow} style={{ animationDelay: `${150 + i * 120}ms` }}>
            <span className={styles.funnelName}>{s.name}</span>
            <span className={styles.funnelTrack}><span className={styles.funnelFill} style={{ width: on ? `${s.w}%` : 0, transitionDelay: `${200 + i * 120}ms` }} /></span>
            <span className={styles.funnelN}>{s.n}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function QuoteScene({ on }: { on: boolean }) {
  const lines = [
    { item: '86" Interactive Flat Panel', qty: 2, amt: 312000 },
    { item: 'Conference Camera + Mic', qty: 1, amt: 98500 },
    { item: 'Installation & Cabling', qty: 1, amt: 42000 }
  ];
  const total = useCountUp(452500 * 1.18, on, 1000);
  return (
    <div className={styles.scene}>
      <div className={styles.quoteHead}><span>Quotation · QT-2026-0418</span><span className={styles.badgeDraft}>Draft</span></div>
      <div className={styles.quoteLines}>
        {lines.map((l, i) => (
          <div key={l.item} className={styles.quoteLine} style={{ animationDelay: `${120 + i * 260}ms` }}>
            <span>{l.item}</span><span className={styles.muted}>× {l.qty}</span><span className={styles.num}>{inr(l.amt)}</span>
          </div>
        ))}
      </div>
      <div className={styles.quoteTotal}>
        <span>Total incl. GST</span>
        <strong><IndianRupee size={15} />{Math.round(total).toLocaleString('en-IN')}</strong>
      </div>
      <div className={styles.quoteSent}><Send size={13} /> Sent to client</div>
    </div>
  );
}

function TmsScene({ on }: { on: boolean }) {
  const pct = useCountUp(72, on);
  const tasks = [
    { name: 'Site survey & measurements', p: 100 },
    { name: 'BOM approval', p: 100 },
    { name: 'Install LED wall', p: 65 },
    { name: 'Handover & training', p: 20 }
  ];
  return (
    <div className={`${styles.scene} ${styles.tms}`}>
      <div className={styles.ring} style={{ ['--p' as string]: pct }}>
        <span><strong>{pct}%</strong>Project</span>
      </div>
      <div className={styles.taskList}>
        {tasks.map((t, i) => (
          <div key={t.name} className={styles.taskRow} style={{ animationDelay: `${120 + i * 140}ms` }}>
            <span className={styles.taskName}>{t.p === 100 ? <CheckCircle2 size={13} className={styles.ok} /> : <ClipboardList size={13} />}{t.name}</span>
            <span className={styles.taskTrack}><span className={styles.taskFill} style={{ width: on ? `${t.p}%` : 0, transitionDelay: `${250 + i * 140}ms` }} /></span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MarketingScene({ on }: { on: boolean }) {
  const steps = ['Submitted', 'In progress', 'Tech review', 'Delivered'];
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!on) { setAt(0); return; }
    const t = window.setInterval(() => setAt((a) => Math.min(a + 1, steps.length - 1)), 550);
    return () => window.clearInterval(t);
  }, [on, steps.length]);
  return (
    <div className={styles.scene}>
      <div className={styles.mrCard}>
        <div className={styles.mrTitle}>Product brochure — MeetIQ launch</div>
        <div className={styles.mrMeta}><span className={styles.chip}>Brochure / Flyer</span><span className={styles.chip}>Social Media Post</span></div>
      </div>
      <div className={styles.stepper}>
        {steps.map((s, i) => (
          <div key={s} className={`${styles.step} ${i <= at ? styles.stepOn : ''}`}>
            <span className={styles.stepDot}>{i < at || (i === at && at === steps.length - 1) ? <CheckCircle2 size={14} /> : i + 1}</span>
            <span className={styles.stepLabel}>{s}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AiScene({ on }: { on: boolean }) {
  const full = '3 projects need attention today: 2 quotations awaiting approval and 1 overdue site visit. Team filed 14 of 16 daily reports.';
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) { setN(0); return; }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setN(full.length); return; }
    const t = window.setInterval(() => setN((x) => (x >= full.length ? x : x + 2)), 28);
    return () => window.clearInterval(t);
  }, [on, full.length]);
  return (
    <div className={styles.scene}>
      <div className={styles.aiHead}><Sparkles size={15} /> AI daily summary</div>
      <p className={styles.aiText}>{full.slice(0, n)}<span className={styles.caret} /></p>
      <div className={styles.aiChips}>
        <span className={`${styles.chip} ${styles.chipWarn}`}>2 approvals</span>
        <span className={`${styles.chip} ${styles.chipDanger}`}>1 overdue</span>
        <span className={`${styles.chip} ${styles.chipOk}`}>14/16 reports</span>
      </div>
    </div>
  );
}

export default function LoginShowcase() {
  const [active, setActive] = useState(0);
  // Bumped on every click, so clicking the tab that is already showing
  // still restarts its (longer) timer.
  const [manualTick, setManualTick] = useState(0);
  const [manual, setManual] = useState(false);
  const duration = manual ? MANUAL_SCENE_MS : SCENE_MS;
  const timer = useRef<number | undefined>(undefined);

  // Always rotates (no pause on hover — the mouse is usually somewhere over
  // this half, which made it look manual). A click jumps to that scene and
  // the timer restarts from it.
  useEffect(() => {
    timer.current = window.setTimeout(() => { setManual(false); setActive((a) => (a + 1) % SCENES.length); }, duration);
    return () => window.clearTimeout(timer.current);
  }, [active, duration, manualTick]);

  const scene = SCENES[active];

  return (
    <section className={styles.showcase} aria-label={`${BRAND.appName} product preview`}>
      <div className={styles.glowA} aria-hidden="true" />
      <div className={styles.glowB} aria-hidden="true" />

      <div className={styles.copy}>
        <span className={styles.eyebrow}><span className={styles.liveDot} />{BRAND.appName} · {BRAND.tagline}</span>
        <h2 key={scene.key} className={styles.headline}>{scene.title}</h2>
        <p key={`${scene.key}-sub`} className={styles.subline}>{scene.sub}</p>
      </div>

      <div className={styles.window} aria-hidden="true">
        <div className={styles.winBar}>
          <span className={styles.dots}><i /><i /><i /></span>
          <span className={styles.winTitle}>{BRAND.appName} · {scene.label}</span>
        </div>
        <div className={styles.winBody}>
          <div className={styles.winSide}>
            {SCENES.map((s, i) => {
              const Icon = s.icon;
              return <span key={s.key} className={`${styles.sideIcon} ${i === active ? styles.sideIconOn : ''}`}><Icon size={15} /></span>;
            })}
          </div>
          <div className={styles.stage}>
            {SCENES.map((s, i) => (
              <div key={s.key} className={`${styles.slide} ${i === active ? styles.slideOn : ''}`}>
                {s.key === 'sales' && <SalesScene on={i === active} />}
                {s.key === 'quote' && <QuoteScene on={i === active} />}
                {s.key === 'tms' && <TmsScene on={i === active} />}
                {s.key === 'marketing' && <MarketingScene on={i === active} />}
                {s.key === 'ai' && <AiScene on={i === active} />}
              </div>
            ))}
          </div>
        </div>

        <span className={`${styles.float} ${styles.floatA}`}><CheckCircle2 size={13} /> Task completed</span>
        <span className={`${styles.float} ${styles.floatB}`}><IndianRupee size={13} /> Quote approved</span>
        <span className={`${styles.float} ${styles.floatC}`}><ClipboardList size={13} /> Daily report filed</span>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Product areas">
        {SCENES.map((s, i) => {
          const Icon = s.icon;
          return (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={i === active}
              className={`${styles.tab} ${i === active ? styles.tabOn : ''}`}
              onClick={() => { setManual(true); setManualTick((t) => t + 1); setActive(i); }}
            >
              <Icon size={14} />
              <span>{s.label}</span>
              {i === active && <span key={`${active}-${manualTick}`} className={styles.tabProgress} style={{ animationDuration: `${duration}ms` }} />}
            </button>
          );
        })}
      </div>
    </section>
  );
}
