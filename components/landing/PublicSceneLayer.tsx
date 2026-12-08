'use client';

import { useCallback, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { publicScene } from './publicScene';
import styles from './publicScene.module.css';

// three.js is only fetched the first time a public page claims the scene.
const Scene = dynamic(() => import('./IntroScene3D'), { ssr: false });

/**
 * The shared 3D background for public pages, mounted once in the root layout
 * so it survives client-side navigation between them (see publicScene.ts).
 * Renders nothing — and loads nothing — until a page claims it.
 */
export default function PublicSceneLayer() {
  const snap = useSyncExternalStore(publicScene.subscribe, publicScene.snapshot, () => '0:0:light');
  const [active, phase, variant] = snap.split(':');
  const attach = useCallback((el: HTMLDivElement | null) => publicScene.attachLayer(el), []);
  if (active !== '1') return null;
  return (
    <div ref={attach} className={styles.layer} aria-hidden>
      <Scene phase={Number(phase)} nodeCount={8} variant={variant as 'light' | 'dark'} rig={{ current: publicScene.rig }} />
    </div>
  );
}
