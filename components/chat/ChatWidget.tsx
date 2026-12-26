'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef } from 'react';
import { MessageCircle } from 'lucide-react';
import { loadChatStatus, setChatOpen, useChat } from '@/lib/chat/client/chatStore';
import styles from './chat.module.css';

// Loaded only when opened: the panel brings the markdown renderer with it.
const ChatPanel = dynamic(() => import('./ChatPanel'), { ssr: false });

/** Renders nothing unless GET /api/chat/status says this user has chat. */
export default function ChatWidget() {
  const { status, open } = useChat();
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    void loadChatStatus();
  }, []);
  // Closing puts the keyboard back on the button that opened it.
  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!status?.available) return null;
  return open ? (
    <ChatPanel />
  ) : (
    <button ref={button} type="button" className={styles.launcher} onClick={() => setChatOpen(true)} aria-label="Open MatrixIQ assistant" title="MatrixIQ Assistant">
      <MessageCircle size={22} aria-hidden />
    </button>
  );
}
