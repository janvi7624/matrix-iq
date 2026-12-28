'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import ChatLauncher from '../chat/ChatLauncher';

// The website assistant's button, on every public page (SiteFooter renders
// it) and on the login page. The panel is loaded only when opened.
const PublicChatPanel = dynamic(() => import('./PublicChatPanel'), { ssr: false });

export default function PublicChat({ login = false }: { login?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {open && <PublicChatPanel login={login} onClose={() => setOpen(false)} />}
      <ChatLauncher open={open} label="Ask about MatrixIQ" onToggle={() => setOpen(!open)} />
    </>
  );
}
