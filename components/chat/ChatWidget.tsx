'use client';

import dynamic from 'next/dynamic';
import { useEffect } from 'react';
import { loadChatStatus, setChatOpen, useChat } from '@/lib/chat/client/chatStore';
import ChatLauncher from './ChatLauncher';

// Loaded only when opened: the panel brings the markdown renderer with it.
const ChatPanel = dynamic(() => import('./ChatPanel'), { ssr: false });

/** Renders nothing unless GET /api/chat/status says this user has chat. */
export default function ChatWidget() {
  const { status, open } = useChat();

  useEffect(() => {
    void loadChatStatus();
  }, []);

  if (!status?.available) return null;
  return (
    <>
      {open && <ChatPanel />}
      <ChatLauncher open={open} label="Open MatrixIQ assistant" onToggle={() => setChatOpen(!open)} />
    </>
  );
}
