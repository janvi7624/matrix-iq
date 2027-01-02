'use client';

import { useEffect } from 'react';
import type { SceneRig } from './IntroScene3D';

/**
 * One 3D network shared by every public (pre-login) page.
 *
 * The canvas lives in the ROOT layout (PublicSceneLayer), so moving between
 * Home, Login, Pricing, Request-a-demo and Platform login is a client-side
 * navigation that never unmounts it: the network simply glides from where
 * the last page put it to where the new page wants it. Pages "claim" the
 * scene with usePublicScene(); signed-in app pages never do, so the layer —
 * and the three.js bundle — stays out of the app entirely.
 *
 * Plain module state (not React state): the rig is read every animation
 * frame, and scroll handlers write it, so nothing here re-renders React
 * except `active`/`phase`/`variant`, which change rarely.
 */
export type ScenePreset = 'home' | 'login' | 'pricing' | 'request-demo' | 'reading' | 'platform-login';

interface PresetDef {
  rig: SceneRig;
  opacity: number;
  variant: 'light' | 'dark';
}

// Desktop placements. Mobile is derived (centred, quieter) in applyPreset.
const PRESETS: Record<Exclude<ScenePreset, 'home'>, PresetDef> = {
  // Around the sign-in card on the right, so the card sits inside the network.
  login: { rig: { x: 4.3, y: 0, scale: 1.2, burst: 1 }, opacity: 0.55, variant: 'light' },
  // Same treatment for the demo form card.
  'request-demo': { rig: { x: 4.4, y: -0.2, scale: 1.2, burst: 1 }, opacity: 0.5, variant: 'light' },
  // Up beside the headline, clear of the plan cards.
  pricing: { rig: { x: 7.4, y: 2.3, scale: 0.7, burst: 0.7 }, opacity: 0.45, variant: 'light' },
  // Text pages (About, Contact, guides …): beside the column of text.
  reading: { rig: { x: 7.5, y: 0.5, scale: 0.7, burst: 0.7 }, opacity: 0.45, variant: 'light' },
  // Dark panel: full network behind the centred card.
  'platform-login': { rig: { x: 0, y: 0, scale: 1.35, burst: 1 }, opacity: 0.9, variant: 'dark' }
};

type Listener = () => void;

const state = {
  active: false,
  phase: 0,
  variant: 'light' as 'light' | 'dark',
  rig: { x: 3.9, y: 0, scale: 1, burst: 0 } as SceneRig,
  opacity: 1,
  layer: null as HTMLElement | null
};
const listeners = new Set<Listener>();
let claims = 0;
let releaseTimer: number | undefined;

function emit() {
  listeners.forEach((l) => l());
}

export const publicScene = {
  /** Mutable — the scene reads it every frame. Write fields, don't replace. */
  rig: state.rig,
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  snapshot() {
    return `${state.active ? 1 : 0}:${state.phase}:${state.variant}`;
  },
  get active() {
    return state.active;
  },
  get phase() {
    return state.phase;
  },
  get variant() {
    return state.variant;
  },
  setPhase(phase: number) {
    if (state.phase === phase) return;
    state.phase = phase;
    emit();
  },
  setVariant(variant: 'light' | 'dark') {
    if (state.variant === variant) return;
    state.variant = variant;
    emit();
  },
  /** Fades via CSS transition on the layer, no React render. */
  setOpacity(opacity: number) {
    state.opacity = opacity;
    if (state.layer) state.layer.style.opacity = String(opacity);
  },
  attachLayer(el: HTMLElement | null) {
    state.layer = el;
    if (el) el.style.opacity = String(state.opacity);
  }
};

function isMobile() {
  return typeof window !== 'undefined' && window.innerWidth < 900;
}

/** 1, falling to 0 as the footer scrolls up, so the footer never cuts the network in half. */
export function footerFade() {
  const footer = document.querySelector('footer');
  if (!footer) return 1;
  const at = footer.getBoundingClientRect().top / window.innerHeight;
  return Math.min(1, Math.max(0, (at - 0.58) / 0.35));
}

function applyPreset(preset: Exclude<ScenePreset, 'home'>) {
  const p = PRESETS[preset];
  const m = isMobile();
  Object.assign(state.rig, m ? { ...p.rig, x: 0, y: p.rig.y - 1, scale: p.rig.scale * 0.75 } : p.rig);
  publicScene.setVariant(p.variant);
  publicScene.setPhase(2);
  publicScene.setOpacity((m ? p.opacity * (preset === 'reading' ? 0.3 : 0.55) : p.opacity) * footerFade());
}

/**
 * Claim the shared scene for this page. 'home' leaves the rig to the
 * landing page's own scroll story; every other preset parks the network.
 * Release is deferred a beat so the next public page's claim (same
 * navigation) keeps the canvas alive instead of tearing it down.
 */
export function usePublicScene(preset: ScenePreset) {
  useEffect(() => {
    claims += 1;
    window.clearTimeout(releaseTimer);
    if (!state.active) {
      state.active = true;
      emit();
    }
    if (preset === 'home') {
      publicScene.setVariant('light');
    } else {
      applyPreset(preset);
      let frame = 0;
      const update = () => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          applyPreset(preset);
        });
      };
      window.addEventListener('resize', update);
      window.addEventListener('scroll', update, { passive: true });
      return () => {
        window.cancelAnimationFrame(frame);
        window.removeEventListener('resize', update);
        window.removeEventListener('scroll', update);
        release();
      };
    }
    return release;
  }, [preset]);
}

function release() {
  claims -= 1;
  window.clearTimeout(releaseTimer);
  releaseTimer = window.setTimeout(() => {
    if (claims <= 0 && state.active) {
      state.active = false;
      emit();
    }
  }, 400);
}
