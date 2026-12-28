'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, CheckSquare, Contact, Copy, FolderKanban, History, LoaderCircle, RotateCcw, SendHorizontal, Square, SquarePen, Trash2, Wrench, X } from 'lucide-react';
import CommonButton from '../ui/CommonButton';
import Link from '../ui/AppLink';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';
import ChatAnswer from './ChatAnswer';
import { ChatAvatar, ChatTitle } from './ChatLauncher';
import {
  deleteConversation, newChat, openConversation, retryLast, sendMessage, setChatLocale, setChatOpen, showChat, showHistory, stopReply, useChat,
  type ChatCard, type ChatItem
} from '@/lib/chat/client/chatStore';
import { answerNote, GREETING, HIDDEN_ANSWER, LOCALES, problemFor, RECORD_LABEL, suggestionsFor, toolStatusText } from '@/lib/chat/client/text';
import styles from './chat.module.css';

const MAX_LENGTH = 2000;
const CARDS_SHOWN = 5;
const PHONE = '(max-width: 640px)';
const ICON: Record<string, typeof Contact> = { lead: Contact, general_task: CheckSquare, tms_task: Wrench, sales_project: FolderKanban };
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function Cards({ records }: { records: ChatCard[] }) {
  const [all, setAll] = useState(false);
  if (!records.length) return null;
  const shown = all ? records : records.slice(0, CARDS_SHOWN);
  return (
    <>
      <ol className={styles.cards} aria-label="Records">
        {shown.map((r, i) => {
          const Icon = ICON[r.type] ?? CheckSquare;
          return (
            <li key={`${r.type}:${r.id}`}>
              {/* On a phone the panel covers the page, so it closes to show the record. */}
              <Link href={r.href} className={styles.card} onClick={() => window.matchMedia(PHONE).matches && setChatOpen(false)}>
                <span className={styles.cardNo}>{i + 1}</span>
                <Icon size={16} aria-hidden />
                <span className={styles.cardText}>
                  <span className={styles.cardTitle}>{r.title}</span>
                  <span className={styles.cardType}>{RECORD_LABEL[r.type] ?? 'Record'}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {records.length > CARDS_SHOWN && (
        <CommonButton variant="link" size="sm" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${records.length}`}</CommonButton>
      )}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy.');
    }
  }
  return <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={copied ? <Check /> : <Copy />} onClick={copy} aria-label={copied ? 'Copied' : 'Copy answer'} title={copied ? 'Copied' : 'Copy'} />;
}

function Answer({ m, live, last }: { m: ChatItem; live: boolean; last: boolean }) {
  const stopped = m.problem === 'stopped';
  const problem = m.problem && !stopped ? problemFor(m.problem) : null;
  const text = m.content.trim();
  const note = live || problem ? null : answerNote(m, stopped);
  const canRetry = last && !live && (stopped || problem?.retry);
  if (m.hidden) return <p className={styles.note}>{HIDDEN_ANSWER}</p>;
  return (
    <div className={styles.answer}>
      {m.tools.map((t, i) => (
        <div key={i} className={styles.tool} data-state={t.state}>
          {t.state === 'running' ? <LoaderCircle size={13} className={styles.spin} aria-hidden /> : t.state === 'done' ? <Check size={13} aria-hidden /> : <AlertTriangle size={13} aria-hidden />}
          {toolStatusText(t.name, t.state)}
        </div>
      ))}
      {live && !text && !m.tools.some((t) => t.state === 'running') && <div className={styles.tool}><LoaderCircle size={13} className={styles.spin} aria-hidden />Thinking…</div>}
      {text && <div className={`${styles.markdown} ${styles.bubble}`}><ChatAnswer text={text} /></div>}
      <Cards records={m.records} />
      {note && <p className={styles.note}><AlertTriangle size={13} aria-hidden />{note}</p>}
      {problem && <p className={styles.problem} role="alert"><AlertTriangle size={15} aria-hidden />{problem.text}</p>}
      {!live && (text || canRetry) && (
        <div className={styles.actions}>
          {text && <CopyButton text={text} />}
          {canRetry && <CommonButton variant="ghost" size="sm" leadingIcon={<RotateCcw />} onClick={retryLast}>Retry</CommonButton>}
        </div>
      )}
    </div>
  );
}

export default function ChatPanel() {
  const chat = useChat();
  const confirm = useConfirm();
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const status = chat.status!;

  useEffect(() => {
    if (chat.view === 'chat') input.current?.focus();
  }, [chat.view, chat.conversationId]);

  // Keep the newest text in view, unless the user scrolled up to read.
  useEffect(() => {
    const el = scroller.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [chat.items, chat.view]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setChatOpen(false);
      return;
    }
    // Full screen on a phone, so Tab stays inside. On desktop the page beside it stays usable.
    if (e.key !== 'Tab' || !window.matchMedia(PHONE).matches) return;
    const all = panel.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), textarea, select');
    if (!all?.length) return;
    const [first, end] = [all[0], all[all.length - 1]];
    const [from, to] = e.shiftKey ? [first, end] : [end, first];
    if (document.activeElement !== from) return;
    e.preventDefault();
    to.focus();
  }

  function send(text: string) {
    if (!text.trim() || chat.running) return;
    follow.current = true;
    setDraft('');
    void sendMessage(text);
  }

  async function remove(id: string, title: string) {
    if (!(await confirm({ title: 'Delete chat', message: `Delete “${title.slice(0, 60)}”? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    if (!(await deleteConversation(id))) toast.error('Could not delete the chat. Please try again.');
  }

  const firstQuestion = chat.items.find((i) => i.role === 'user')?.content ?? 'this chat';
  const inHistory = chat.view === 'history';

  return (
    <div ref={panel} className={styles.panel} role="dialog" aria-label="MatrixIQ assistant" onKeyDown={onKeyDown}>
      <header className={styles.header}>
        {inHistory ? <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<ArrowLeft />} onClick={showChat} aria-label="Back to chat" /> : <ChatAvatar large />}
        {inHistory ? <h2 className={`${styles.titleBox} ${styles.title}`}>Your chats</h2> : <ChatTitle>MatrixIQ Assistant</ChatTitle>}
        {!inHistory && (
          <>
            <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<SquarePen />} onClick={newChat} aria-label="New chat" title="New chat" />
            <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<History />} onClick={() => void showHistory()} aria-label="Chat history" title="History" />
            {chat.conversationId && <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<Trash2 />} onClick={() => void remove(chat.conversationId!, firstQuestion)} aria-label="Delete this chat" title="Delete" />}
          </>
        )}
        <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<X />} onClick={() => setChatOpen(false)} aria-label="Close chat" title="Close" />
      </header>

      {inHistory ? (
        <div className={styles.body}>
          {chat.historyFailed ? (
            <p className={styles.problem} role="alert"><AlertTriangle size={15} aria-hidden />Could not load your chats.<CommonButton variant="link" size="sm" onClick={() => void showHistory()}>Retry</CommonButton></p>
          ) : !chat.history ? (
            <p className={styles.muted}>Loading…</p>
          ) : !chat.history.length ? (
            <p className={styles.muted}>No chats yet.</p>
          ) : (
            <ul className={styles.historyList}>
              {chat.history.map((c) => (
                <li key={c.id} className={styles.historyRow}>
                  <button type="button" className={styles.historyOpen} onClick={() => void openConversation(c.id)}>
                    <span className={styles.cardTitle}>{c.title || 'Chat'}</span>
                    <span className={styles.cardType}>{when(c.last_message_at)}</span>
                  </button>
                  <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<Trash2 />} onClick={() => void remove(c.id, c.title)} aria-label={`Delete chat: ${c.title}`} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <div
            ref={scroller}
            className={styles.body}
            role="log"
            aria-live="polite"
            aria-busy={chat.running}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
            }}
          >
            {chat.loading && <p className={styles.muted}>Loading…</p>}
            {!chat.loading && !chat.items.length && (
              <div className={styles.welcome}>
                <div className={styles.answerRow}>
                  <ChatAvatar />
                  <p className={styles.bubble}>{GREETING[chat.locale](status.name.split(' ')[0])}</p>
                </div>
                <div className={styles.suggestions}>
                  {suggestionsFor(status.modules, chat.locale).map((s) => (
                    <button key={s} type="button" className={styles.suggestion} onClick={() => send(s)}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {chat.items.map((m, i) =>
              m.role === 'user' ? <div key={m.key} className={styles.question}>{m.content}</div> : (
                <div key={m.key} className={styles.answerRow}>
                  <ChatAvatar />
                  <Answer m={m} last={i === chat.items.length - 1} live={chat.running && i === chat.items.length - 1} />
                </div>
              )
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
              maxLength={MAX_LENGTH}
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
            {chat.running ? (
              <CommonButton type="button" variant="secondary" iconOnly leadingIcon={<Square />} onClick={stopReply} aria-label="Stop" title="Stop" />
            ) : (
              <CommonButton type="submit" variant="primary" iconOnly leadingIcon={<SendHorizontal />} disabled={!draft.trim() || chat.loading} aria-label="Send" title="Send" />
            )}
          </form>
          <footer className={styles.footer}>
            <span>{status.builtIn ? 'Only data you can already see. No AI used.' : 'Uses only data you can already see.'}</span>
            <div role="group" aria-label="Reply language when a message does not make it clear" className={styles.locales}>
              {LOCALES.map((l) => (
                <button key={l.key} type="button" className={styles.locale} aria-pressed={chat.locale === l.key} aria-label={l.name} onClick={() => setChatLocale(l.key)}>{l.label}</button>
              ))}
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
