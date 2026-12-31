'use client';

import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import Script from 'next/script';
import type { CollectorConfig } from '@/lib/obedien/config';
import styles from './requestDemo.module.css';

// The Obedien consent form inside our own form (mode="compact": no buttons of
// its own; we save it when the visitor submits). Its wording and purposes come
// from the consent flow published in Obedien — docs/obedien.md.
//
// The element is made by hand, not as JSX: it is upgraded by an outside script
// after React has rendered, and setAttribute works before and after that.

export type CollectorStatus = 'loading' | 'ready' | 'unavailable';

export interface CollectorHandle {
  /** A purpose marked "required for the service" is not ticked. */
  requiredMissing(): boolean;
  /** Records the ticked purposes. Rejects with an error that has Obedien's `code`. */
  save(assertion: string): Promise<'accept' | 'reject'>;
  /** Clears a saved choice, so the visitor can choose again. */
  startOver(): void;
}

interface ObedienElement extends HTMLElement {
  requiredMissing?: boolean;
  save?: () => Promise<{ decision: 'accept' | 'reject' }>;
}

const LOAD_TIMEOUT_MS = 12_000;

export default function ConsentCollector({ config, onStatus, ref }: { config: CollectorConfig; onStatus: (status: CollectorStatus) => void; ref: Ref<CollectorHandle> }) {
  const box = useRef<HTMLDivElement>(null);
  const element = useRef<ObedienElement | null>(null);
  const { publishableKey, apiBase } = config;

  useEffect(() => {
    const el = document.createElement('obedien-consent') as ObedienElement;
    el.setAttribute('publishable-key', publishableKey);
    el.setAttribute('api-base', apiBase);
    el.setAttribute('mode', 'compact');
    let loaded = false;
    const giveUp = () => {
      if (!loaded) onStatus('unavailable');
    };
    const timer = setTimeout(giveUp, LOAD_TIMEOUT_MS);
    el.addEventListener('consent:loaded', () => {
      loaded = true;
      clearTimeout(timer);
      onStatus('ready');
    });
    // Before it has loaded: wrong key, origin not allowed, no published flow, no network.
    el.addEventListener('consent:error', giveUp);
    element.current = el;
    box.current?.append(el);
    return () => {
      clearTimeout(timer);
      el.remove();
      element.current = null;
    };
  }, [publishableKey, apiBase, onStatus]);

  useImperativeHandle(
    ref,
    () => ({
      requiredMissing: () => !!element.current?.requiredMissing,
      save: async (assertion) => {
        const el = element.current;
        if (!el?.save) throw new Error('The consent form is not ready.');
        el.setAttribute('identity-assertion', assertion);
        return (await el.save()).decision;
      },
      startOver: () => element.current?.removeAttribute('identity-assertion')
    }),
    []
  );

  return (
    <>
      <div ref={box} className={styles.collector} />
      <Script src={config.scriptSrc} integrity={config.integrity} crossOrigin="anonymous" onError={() => onStatus('unavailable')} />
    </>
  );
}
