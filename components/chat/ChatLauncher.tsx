'use client';

import { useEffect, useRef } from 'react';
import { MessageCircle, X } from 'lucide-react';
import MatrixIqMark from '../MatrixIqMark';
import styles from './chat.module.css';

// Shared by the staff chat and the website chat, so both look the same.

/** The round chat button. It pulses while closed, and closes the chat while open. */
export default function ChatLauncher({ open, label, onToggle }: { open: boolean; label: string; onToggle: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // Closing puts the keyboard back on the button that opened it.
  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const text = open ? 'Hide chat' : label;
  return (
    <button ref={button} type="button" className={styles.launcher} onClick={onToggle} aria-expanded={open} aria-label={text} title={text}>
      {open ? <X size={24} aria-hidden /> : <MessageCircle size={26} aria-hidden />}
    </button>
  );
}

/** The assistant's picture. Decorative: the name is next to it or in the title. */
export function ChatAvatar({ large = false }: { large?: boolean }) {
  return (
    <span className={large ? styles.avatarLarge : styles.avatar} aria-hidden>
      <MatrixIqMark size={large ? 24 : 15} />
    </span>
  );
}

export function ChatTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.titleBox}>
      <h2 className={styles.title}>{children}</h2>
      <p className={styles.online}>Online · Replies in seconds</p>
    </div>
  );
}
