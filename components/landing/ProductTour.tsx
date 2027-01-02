'use client';

import { useEffect, useRef, useState } from 'react';
import { PRODUCT } from '@/lib/landingContent';
import styles from './productTour.module.css';

const STEP_MS = 5000;

// Pictures of real screens with sample data: one is loaded at a time, and
// phones get a picture taken on a phone so that the text stays readable.
// The screens change by themselves while the tour is in view. Pointing at it or
// focusing it pauses that; choosing a screen stops it. Off for reduced motion.
export default function ProductTour() {
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(true);
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const s = PRODUCT.screens[index];

  useEffect(() => {
    if (!root.current) return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.25 });
    io.observe(root.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!auto || paused || !inView || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const next = (index + 1) % PRODUCT.screens.length;
    // Fetched ahead, so the change doesn't show an empty frame.
    const phone = window.matchMedia('(max-width: 560px)').matches;
    new Image().src = `/product/${PRODUCT.screens[next].key}${phone ? '-phone' : ''}.webp`;
    const timer = window.setTimeout(() => setIndex(next), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [auto, paused, inView, index]);

  function choose(i: number) {
    setAuto(false);
    setIndex(i);
  }

  return (
    <div
      ref={root}
      className={styles.tour}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className={styles.tabs} role="group" aria-label="Choose a screen">
        {PRODUCT.screens.map((x, i) => (
          <button key={x.key} type="button" aria-pressed={i === index} className={styles.tab} onClick={() => choose(i)}>{x.label}</button>
        ))}
      </div>
      <figure className={styles.figure}>
        <div className={styles.frame}>
          <div className={styles.bar} aria-hidden><i /><i /><i /></div>
          <picture key={s.key} className={styles.shot}>
            <source media="(max-width: 560px)" srcSet={`/product/${s.key}-phone.webp`} width={780} height={1360} />
            <img src={`/product/${s.key}.webp`} alt={s.alt} width={1600} height={1000} loading="lazy" decoding="async" />
          </picture>
        </div>
        {/* All captions share one cell, so the page doesn't move when they differ in length. */}
        <figcaption className={styles.caption} aria-live={auto ? 'off' : 'polite'}>
          {PRODUCT.screens.map((x, i) => (
            <span key={x.key} className={i === index ? undefined : styles.captionOff} aria-hidden={i !== index}>{x.body}</span>
          ))}
        </figcaption>
      </figure>
    </div>
  );
}
