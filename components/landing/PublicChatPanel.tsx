'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, LoaderCircle, RotateCcw, SendHorizontal, X } from 'lucide-react';
import ChatAnswer from '../chat/ChatAnswer';
import { ChatAvatar, ChatTitle } from '../chat/ChatLauncher';
import CommonButton from '../ui/CommonButton';
import { LOCALES, type ChatLocale } from '@/lib/chat/client/text';
import { PUBLIC_MESSAGE_MAX, PUBLIC_REPLY_MAX, PUBLIC_TURNS_MAX } from '@/lib/chat/public/limits';
import type { GuideLink } from '@/lib/chat/public/siteGuide';
import styles from '../chat/chat.module.css';

interface Item {
  role: 'user' | 'assistant';
  content: string;
  links?: GuideLink[];
}

const GREETING: Record<ChatLocale, string> = {
  en: 'Hi! What would you like to know about MatrixIQ?',
  hi: 'नमस्ते! MatrixIQ के बारे में क्या जानना चाहते हैं?',
  gu: 'નમસ્તે! MatrixIQ વિશે શું જાણવા માંગો છો?'
};
const QUESTIONS: Record<ChatLocale, string[]> = {
  en: ['What does MatrixIQ do?', 'How much does it cost?', 'Is there a free trial?', 'How do I get a demo?'],
  hi: ['MatrixIQ क्या है?', 'इसकी कीमत क्या है?', 'क्या ट्रायल मिलता है?', 'डेमो कैसे लें?'],
  gu: ['MatrixIQ શું છે?', 'તેની કિંમત શું છે?', 'શું ટ્રાયલ મળે છે?', 'ડેમો કેવી રીતે લેવો?']
};
const SIGN_IN: Record<ChatLocale, string> = { en: 'I cannot sign in', hi: 'साइन इन नहीं हो रहा', gu: 'સાઇન ઇન થતું નથી' };
const PHONE = '(max-width: 640px)';

// Kept while the visitor moves between public pages; gone on reload. Never stored.
let kept: { items: Item[]; locale: ChatLocale } = { items: [], locale: 'en' };

export default function PublicChatPanel({ login, onClose }: { login: boolean; onClose: () => void }) {
  const [items, setItems] = useState<Item[]>(kept.items);
  const [locale, setLocale] = useState<ChatLocale>(kept.locale);
  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    kept = { items, locale };
  }, [items, locale]);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [items, waiting, failed]);

  /** `before` = the chat without the question being asked. */
  async function ask(question: string, before: Item[]) {
    // The clicked suggestion or Retry button disappears: keep the keyboard in the panel, so Escape still works.
    if (document.activeElement !== input.current) panel.current?.focus();
    setItems([...before, { role: 'user', content: question }]);
    setWaiting(true);
    setFailed(false);
    try {
      const response = await fetch('/api/public/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question, locale, history: before.slice(-PUBLIC_TURNS_MAX).map((i) => ({ role: i.role, content: i.content.slice(0, PUBLIC_REPLY_MAX) })) })
      });
      if (!response.ok) throw new Error(String(response.status));
      const answer = (await response.json()) as { text: string; links: GuideLink[] };
      setItems([...before, { role: 'user', content: question }, { role: 'assistant', content: answer.text, links: answer.links }]);
    } catch {
      setFailed(true);
    } finally {
      setWaiting(false);
    }
  }
  function send(text: string) {
    const question = text.trim();
    if (!question || waiting) return;
    setDraft('');
    // A question that failed is replaced, not sent as history.
    void ask(question, failed ? items.slice(0, -1) : items);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return onClose();
    // Full screen on a phone, so Tab stays inside.
    if (e.key !== 'Tab' || !window.matchMedia(PHONE).matches) return;
    const all = panel.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), textarea');
    if (!all?.length) return;
    const [from, to] = e.shiftKey ? [all[0], all[all.length - 1]] : [all[all.length - 1], all[0]];
    if (document.activeElement !== from) return;
    e.preventDefault();
    to.focus();
  }

  return (
    <div ref={panel} className={styles.panel} role="dialog" tabIndex={-1} aria-label="Ask about MatrixIQ" onKeyDown={onKeyDown}>
      <header className={styles.header}>
        <ChatAvatar large />
        <ChatTitle>MatrixIQ Assistant</ChatTitle>
        <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<X />} onClick={onClose} aria-label="Close chat" title="Close" />
      </header>
      <div ref={scroller} className={styles.body} role="log" aria-live="polite" aria-busy={waiting}>
        {!items.length && (
          <div className={styles.welcome}>
            <div className={styles.answerRow}>
              <ChatAvatar />
              <p className={styles.bubble}>{GREETING[locale]}</p>
            </div>
            <div className={styles.suggestions}>
              {[...(login ? [SIGN_IN[locale]] : []), ...QUESTIONS[locale]].slice(0, 4).map((q) => (
                <button key={q} type="button" className={styles.suggestion} onClick={() => send(q)}>{q}</button>
              ))}
            </div>
          </div>
        )}
        {items.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className={styles.question}>{m.content}</div>
          ) : (
            <div key={i} className={styles.answerRow}>
              <ChatAvatar />
              <div className={styles.answer}>
              <div className={`${styles.markdown} ${styles.bubble}`}><ChatAnswer text={m.content} /></div>
              {!!m.links?.length && (
                <div className={styles.links}>
                  {m.links.filter((l) => !(login && l.href === '/login')).map((l) => (
                    <CommonButton key={l.href} href={l.href} variant="outlined" size="sm" onClick={() => window.matchMedia(PHONE).matches && onClose()}>{l.label}</CommonButton>
                  ))}
                </div>
              )}
              </div>
            </div>
          )
        )}
        {waiting && <div className={styles.tool}><LoaderCircle size={13} className={styles.spin} aria-hidden />Thinking…</div>}
        {failed && (
          <p className={styles.problem} role="alert">
            <AlertTriangle size={15} aria-hidden />Could not get an answer.
            <CommonButton variant="ghost" size="sm" leadingIcon={<RotateCcw />} onClick={() => void ask(items[items.length - 1].content, items.slice(0, -1))}>Retry</CommonButton>
          </p>
        )}
      </div>
      <form
        className={styles.composer}
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          ref={input}
          className={styles.input}
          rows={1}
          maxLength={PUBLIC_MESSAGE_MAX}
          value={draft}
          placeholder="Type your question…"
          aria-label="Message"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // isComposing: Enter picks a word in Gujarati / Hindi keyboards.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        <CommonButton type="submit" variant="primary" iconOnly leadingIcon={<SendHorizontal />} disabled={!draft.trim() || waiting} aria-label="Send" title="Send" />
      </form>
      <footer className={styles.footer}>
        <span>Please don&apos;t share personal details.</span>
        <div role="group" aria-label="Language" className={styles.locales}>
          {LOCALES.map((l) => (
            <button key={l.key} type="button" className={styles.locale} aria-pressed={locale === l.key} aria-label={l.name} onClick={() => setLocale(l.key)}>{l.label}</button>
          ))}
        </div>
      </footer>
    </div>
  );
}
