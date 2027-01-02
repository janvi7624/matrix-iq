'use client';

import { useState } from 'react';
import { PRODUCT } from '@/lib/landingContent';
import styles from './productTour.module.css';

// Pictures of real screens with sample data: one is loaded at a time, and
// phones get a picture taken on a phone so that the text stays readable.
export default function ProductTour() {
  const [index, setIndex] = useState(0);
  const s = PRODUCT.screens[index];
  return (
    <div className={styles.tour}>
      <div className={styles.tabs} role="group" aria-label="Choose a screen">
        {PRODUCT.screens.map((x, i) => (
          <button key={x.key} type="button" aria-pressed={i === index} className={styles.tab} onClick={() => setIndex(i)}>{x.label}</button>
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
        <figcaption className={styles.caption} aria-live="polite">{s.body}</figcaption>
      </figure>
    </div>
  );
}
