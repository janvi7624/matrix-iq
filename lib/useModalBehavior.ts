'use client';

import { RefObject, useEffect, useRef } from 'react';

// Mount-order stack of every currently-open modal using this hook. A modal
// opened from inside another one (e.g. Person Performance Dashboard opened
// from within Department Health detail) is the only one that should react
// to Escape/Tab — without this, both modals' listeners fire on the same
// keydown (stopPropagation doesn't stop sibling listeners on the same
// target) and Escape would close both at once instead of just the top one.
const modalStack: symbol[] = [];

// The body scroll lock is reference-counted at MODULE level, because it is a
// property of the document, not of any one modal.
//
// It used to be a per-instance snapshot: each modal remembered
// document.body.style.overflow on open and wrote it back on close. That
// breaks the moment modals nest (the same case modalStack above exists for).
// The inner modal snapshots the OUTER one's 'hidden', and when both unmount
// together — which is what a route change does — React destroys the parent's
// effect before the child's, so the child writes 'hidden' back last and the
// page it navigated TO loads unscrollable.
//
// Concretely: Dashboard -> Department Health -> a person -> one of their
// projects left /projects/[id] with no scrollbar until a hard refresh, since
// only a reload clears the stale inline style.
//
// Counting instead of snapshotting makes the result independent of cleanup
// order: the lock is applied on the first acquire and released only on the
// last, whichever modal happens to go first.
let scrollLockCount = 0;
let overflowBeforeFirstLock = '';

function lockBodyScroll(): void {
  if (scrollLockCount === 0) {
    overflowBeforeFirstLock = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function unlockBodyScroll(): void {
  // Floored at zero so a double-invoked cleanup (React 18 StrictMode mounts
  // effects twice in development) can't drive the count negative and leave
  // the next real lock unable to reach zero again.
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = overflowBeforeFirstLock;
  }
}

// The three things every modal in this app needs and which most of them were
// missing: Escape from anywhere (not just while one specific input has focus),
// a Tab focus trap so keyboard users can't wander into the page behind, and a
// body scroll lock so the background doesn't move under the overlay. Also
// returns focus to whatever was focused before the modal opened, instead of
// dropping the user at the top of the document on close.
//
// Attach the returned ref to the dialog's own card element (the thing with
// role="dialog"), not the overlay.
export function useModalBehavior(onClose: () => void): RefObject<HTMLDivElement | null> {
  const cardRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const idRef = useRef<symbol>(undefined);
  if (!idRef.current) idRef.current = Symbol('modal');

  useEffect(() => {
    modalStack.push(idRef.current as symbol);
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const focusable = cardRef.current?.querySelector<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    );
    (focusable ?? cardRef.current)?.focus();
    return () => {
      const i = modalStack.indexOf(idRef.current as symbol);
      if (i !== -1) modalStack.splice(i, 1);
      restoreFocusRef.current?.focus?.();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Not the topmost modal — leave this key event for whichever one is.
      if (modalStack[modalStack.length - 1] !== idRef.current) return;
      if (e.key === 'Escape') {
        // An open ui/Dropdown inside this modal takes the first Escape: it
        // closes its own list (which is portalled outside the card). Without
        // this, Escape on a list threw away the whole form behind it.
        const list = cardRef.current?.querySelector('button[role="combobox"][aria-haspopup="listbox"][aria-expanded="true"]');
        const target = e.target as Node;
        if (list && target !== document.body && (list.contains(target) || !cardRef.current?.contains(target))) return;
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !cardRef.current) return;
      const focusable = cardRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    // Capture phase so Escape reaches this before any inner control that also
    // listens for it (e.g. a search input that clears on Escape).
    document.addEventListener('keydown', onKeyDown, true);
    lockBodyScroll();
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      unlockBodyScroll();
    };
  }, [onClose]);

  useRevealNewErrors(cardRef);

  return cardRef;
}

// Error messages and alerts, by role or by class name. CSS-module class names
// keep the authored name inside the hash (quotationHistory_loginError__x1y2),
// so [class*="rror"] matches loginError, errorText, callError, formError…
const ERROR_SELECTOR = '[role="alert"], [class*="rror"]';

/**
 * A pop-up's card scrolls on its own (max-height + overflow), and most forms
 * render their error near the top while Save sits at the bottom. On a phone
 * that put the message off-screen: you tapped Save, the error appeared above
 * where you were looking, and it read as "nothing happened" / "the error is
 * hidden under the pop-up". Whenever a NEW error shows up inside the card and
 * isn't on screen, scroll it into view. Lives here so every Modal, Drawer,
 * ConfirmDialog and PromptDialog gets it.
 */
function useRevealNewErrors(cardRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof MutationObserver === 'undefined') return;

    const keyOf = (el: Element) => (el.textContent || '').trim();
    const isShown = (el: Element) => el.getClientRects().length > 0 && !!keyOf(el);
    // Errors already on screen when the pop-up opened aren't "new".
    const seen = new Map<Element, string>();
    card.querySelectorAll(ERROR_SELECTOR).forEach((el) => { if (isShown(el)) seen.set(el, keyOf(el)); });

    let frame = 0;
    const check = () => {
      frame = 0;
      let target: Element | null = null;
      card.querySelectorAll(ERROR_SELECTOR).forEach((el) => {
        if (!isShown(el)) { seen.delete(el); return; }
        const key = keyOf(el);
        if (seen.get(el) !== key) {
          seen.set(el, key);
          // Outermost new error only: skip an icon/text nested inside one we've already picked.
          if (!target || !target.contains(el)) target = target ?? el;
        }
      });
      if (!target) return;
      const el = target as HTMLElement;
      const rect = el.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      const viewTop = Math.max(box.top, 0);
      const viewBottom = Math.min(box.bottom, window.innerHeight);
      if (rect.top < viewTop || rect.bottom > viewBottom) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    };

    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(check);
    });
    observer.observe(card, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [cardRef]);
}
