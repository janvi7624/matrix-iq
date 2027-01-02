'use client';

import { useEffect } from 'react';
import { footerFade, publicScene, usePublicScene } from './publicScene';

// The homepage's motion for the /features pages: the shared 3D network
// connects on load, sits beside the hero, then drifts behind each section as
// the page scrolls (right → centre → left …) and returns for the final call to
// action — plus the same GSAP fade-up reveals on [data-reveal]. Sections opt
// in with data-scene="right|center|left" (+ data-scene-op for opacity).
// Reduced motion: network parked beside the hero, content shown statically.

type Rig = { x: number; y: number; scale: number; burst: number };
const RIGS: Record<string, Rig> = {
  hero: { x: 3.9, y: 0, scale: 1, burst: 0 },
  right: { x: 6.6, y: -0.4, scale: 0.7, burst: 0.4 },
  center: { x: 0, y: 0, scale: 1.2, burst: 1 },
  left: { x: -7.2, y: -0.5, scale: 0.6, burst: 0.35 }
};

const smooth = (t: number) => t * t * (3 - 2 * t);

export default function FeatureMotion() {
  // 'home' = this page drives the rig itself (same contract as the homepage).
  usePublicScene('home');

  // Network connects on load, like the homepage hero.
  useEffect(() => {
    publicScene.setPhase(0);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      publicScene.setPhase(2);
      return;
    }
    const a = window.setTimeout(() => publicScene.setPhase(1), 350);
    const b = window.setTimeout(() => publicScene.setPhase(2), 1300);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, []);

  // Scroll story: rig interpolated between section anchors.
  useEffect(() => {
    const rig = publicScene.rig;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      const mobile = window.innerWidth < 900;
      const keys: { at: number; rig: Rig; op: number }[] = [{ at: 0, rig: RIGS.hero, op: 1 }];
      document.querySelectorAll<HTMLElement>('[data-scene]').forEach((el) => {
        const top = el.getBoundingClientRect().top + window.scrollY;
        const rigKey = el.dataset.scene || 'center';
        keys.push({ at: Math.max(1, top - vh * 0.45), rig: RIGS[rigKey] || RIGS.center, op: Number(el.dataset.sceneOp || 0.45) });
      });
      keys.sort((p, q) => p.at - q.at);
      const y = reduce ? 0 : window.scrollY;
      const i = keys.findIndex((k) => k.at > y);
      let from = keys[keys.length - 1];
      let to = from;
      let t = 1;
      if (i === 0) t = 0;
      else if (i > 0) {
        from = keys[i - 1];
        to = keys[i];
        t = smooth(Math.min(1, Math.max(0, (y - from.at) / Math.max(1, to.at - from.at))));
      }
      const lerp = (p: number, q: number) => p + (q - p) * t;
      const x = lerp(from.rig.x, to.rig.x);
      const ry = lerp(from.rig.y, to.rig.y);
      const scale = lerp(from.rig.scale, to.rig.scale);
      // Narrow screens: the hero copy fills the width, so while it is on screen
      // the network sits low, in the space reserved under the buttons
      // (featurePage.module.css), never behind the headline. Further down it
      // is centred and faint so section text always wins.
      const heroEl = document.querySelector<HTMLElement>('#main > section');
      const inHero = !!heroEl && y < heroEl.offsetHeight - vh * 0.55;
      // Centre of the free space between the hero buttons and the hero's
      // bottom edge, in scene units (≈ vh/12 px per unit, measured).
      let gapY = -4.3;
      const ctas = heroEl?.querySelector<HTMLElement>('[data-hero-ctas]');
      if (heroEl && ctas) {
        const gapTop = ctas.getBoundingClientRect().bottom;
        const gapBottom = Math.min(vh, heroEl.getBoundingClientRect().bottom);
        gapY = Math.max(-5, Math.min(0, -((gapTop + gapBottom) / 2 - vh / 2) / (vh / 12)));
      }
      if (mobile) {
        rig.x = x * 0.25;
        rig.y = inHero ? gapY : ry * 0.5;
        rig.scale = inHero ? 0.72 : scale * 0.8;
      } else {
        rig.x = x;
        rig.y = ry;
        rig.scale = scale;
      }
      rig.burst = lerp(from.rig.burst, to.rig.burst);
      publicScene.setOpacity((mobile ? (inHero ? 0.55 : lerp(from.op, to.op) * 0.35) : lerp(from.op, to.op)) * footerFade());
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

  // Section reveals — GSAP loaded lazily, exactly as on the homepage.
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-feature-root]');
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let ctx: { revert: () => void } | undefined;
    let cancelled = false;
    (async () => {
      const { gsap } = await import('gsap');
      const { ScrollTrigger } = await import('gsap/ScrollTrigger');
      if (cancelled) return;
      gsap.registerPlugin(ScrollTrigger);
      ctx = gsap.context(() => {
        ScrollTrigger.batch('[data-reveal]', {
          start: 'top 88%',
          once: true,
          onEnter: (els) => gsap.fromTo(els, { y: 32, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, stagger: 0.08, ease: 'power3.out' })
        });
        gsap.fromTo('[data-flow-fill]', { scaleX: 0 }, {
          scaleX: 1,
          ease: 'none',
          transformOrigin: 'left center',
          scrollTrigger: { trigger: '[data-flow]', start: 'top 80%', end: 'bottom 55%', scrub: true }
        });
      }, root);
      root.dataset.motion = 'true';
    })();
    return () => {
      cancelled = true;
      ctx?.revert();
      delete root.dataset.motion;
    };
  }, []);

  return null;
}
