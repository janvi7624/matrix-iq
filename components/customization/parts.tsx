'use client';

import { FormEvent, KeyboardEvent, ReactNode, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, CheckCircle2, Clock, Download, FileText, FolderOpen, History, MessageSquare, Paperclip, Send, UserCheck, XCircle, type LucideIcon } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import EmptyState from '@/components/ui/EmptyState';
import type { CustomizationEvent, CustomizationStatus } from '@/lib/platform/customizationRules';
import { CUSTOMIZATION_STAGES, formatMoment, formatSize, historyTitle, isFinished, isMessage, isStopped, stageIndex, type GuideTone } from '@/lib/platform/customizationGuide';
import s from './customization.module.css';

// Shared by the organization's Customization Requests page and the Platform's
// request page: where a request stands, its sub-tabs, messages, files, history.

export type Side = 'client' | 'platform';

/* ------------------------------------ stages ------------------------------------ */

/** The six stages with the current one marked. Nothing is marked on a stopped request. */
export function StageTracker({ status, side }: { status: CustomizationStatus; side: Side }) {
  const at = stageIndex(status);
  if (isStopped(status)) return null;
  const done = (i: number) => i < at || isFinished(status);
  return (
    <div className={s.tracker}>
      <p className={s.trackerNow}>
        Step {at + 1} of {CUSTOMIZATION_STAGES.length}: <strong>{CUSTOMIZATION_STAGES[at][side]}</strong>
      </p>
      <ol className={s.stages}>
        {CUSTOMIZATION_STAGES.map((stage, i) => (
          <li key={stage.key} className={`${s.stage} ${done(i) ? s.stageDone : i === at ? s.stageNow : ''}`} aria-current={i === at ? 'step' : undefined}>
            <span className={s.stageDot} aria-hidden="true">{done(i) ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
            <span className={s.stageName}>
              {stage[side]}
              {done(i) && <span className="mx-sr-only"> (done)</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The same six stages as a thin bar, for a list row. */
export function StageBar({ status, side }: { status: CustomizationStatus; side: Side }) {
  const at = stageIndex(status);
  if (at < 0) return null;
  return (
    <span className={s.bar}>
      <span className={s.barTrack} aria-hidden="true">
        {CUSTOMIZATION_STAGES.map((stage, i) => <span key={stage.key} className={i < at || isFinished(status) ? s.barDone : i === at ? s.barNow : ''} />)}
      </span>
      <span>Step {at + 1} of {CUSTOMIZATION_STAGES.length} · {CUSTOMIZATION_STAGES[at][side]}</span>
    </span>
  );
}

const TONE_ICON: Record<GuideTone, LucideIcon> = { info: Clock, action: UserCheck, done: CheckCircle2, stopped: XCircle };

export function StatusPill({ tone, children }: { tone: GuideTone; children: ReactNode }) {
  return <span className={`${s.pill} ${s[`tone_${tone}`]}`}>{children}</span>;
}

/** "What happens now": the one thing to read first. Anything to do goes in `children`. */
export function NextCard({ tone, title, text, children }: { tone: GuideTone; title: string; text: ReactNode; children?: ReactNode }) {
  const Icon = TONE_ICON[tone];
  return (
    <section className={`${s.next} ${s[`next_${tone}`]}`}>
      <span className={s.nextIcon} aria-hidden="true"><Icon size={20} /></span>
      <div className={s.nextBody}>
        <h2 className={s.nextTitle}>{title}</h2>
        <p className={s.nextText}>{text}</p>
        {children}
      </div>
    </section>
  );
}

/* ----------------------------------- sub-tabs ----------------------------------- */

export interface SubTab<K extends string> {
  key: K;
  label: string;
  icon: LucideIcon;
  count?: number;
  /** A dot: there is something unsaved (or waiting) here. Say what in `note`. */
  note?: string;
}

/** Keeps ?tab= in the address, so a refresh or a shared link opens the same tab. */
export function rememberTab(tab: string): void {
  const params = new URLSearchParams(window.location.search);
  params.set('tab', tab);
  window.history.replaceState(null, '', `?${params.toString()}`);
}

/** Calls `onTab` when a link changes ?tab= while the page stays open, such as a notification about what is already on screen. */
export function useLinkedTab(onTab: (tab: string | null) => void): void {
  const linked = useSearchParams().get('tab');
  const [seen, setSeen] = useState(linked);
  if (linked !== seen) {
    setSeen(linked);
    onTab(linked);
  }
}

export function SubTabs<K extends string>({ id, tabs, value, onChange, label }: { id: string; tabs: SubTab<K>[]; value: K; onChange: (key: K) => void; label: string }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  function onKeyDown(e: KeyboardEvent) {
    const at = tabs.findIndex((t) => t.key === value);
    const to = e.key === 'ArrowRight' ? (at + 1) % tabs.length : e.key === 'ArrowLeft' ? (at - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(tabs[to].key);
    refs.current[tabs[to].key]?.focus();
  }
  return (
    <div className={s.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map(({ key, label: text, icon: Icon, count, note }) => {
        const on = key === value;
        return (
          <button
            key={key}
            ref={(el) => { refs.current[key] = el; }}
            type="button"
            role="tab"
            id={`${id}-tab-${key}`}
            aria-controls={`${id}-panel-${key}`}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            className={`${s.tab} ${on ? s.tabOn : ''}`}
            onClick={() => onChange(key)}
          >
            <Icon size={15} aria-hidden="true" />
            {text}
            {count ? <span className={s.tabCount}>{count}</span> : null}
            {note && <span className={s.tabDot} title={note}><span className="mx-sr-only">{note}</span></span>}
          </button>
        );
      })}
    </div>
  );
}

/** Stays on the page while hidden, so text typed in a tab survives switching tabs. */
export function TabPanel({ id, tab, active, children }: { id: string; tab: string; active: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${id}-panel-${tab}`} aria-labelledby={`${id}-tab-${tab}`} hidden={tab !== active} className={s.panel}>
      {children}
    </div>
  );
}

/* ------------------------------------- cards ------------------------------------- */

export function Card({ title, icon: Icon, hint, actions, children }: { title: ReactNode; icon?: LucideIcon; hint?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.card}>
      <header className={s.cardHead}>
        <div>
          <h3 className={s.cardTitle}>{Icon && <Icon size={17} aria-hidden="true" />}{title}</h3>
          {hint && <p className={s.cardHint}>{hint}</p>}
        </div>
        {actions && <div className={s.row}>{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** Label and value pairs. Empty values are left out. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className={s.facts}>
      {items.filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

/** Text someone wrote, with its line breaks; `empty` when there is none. */
export function LongText({ text, empty }: { text: string; empty: string }) {
  return text.trim() ? <div className={s.longText}>{text}</div> : <p className={s.muted}>{empty}</p>;
}

/* ------------------------------------ messages ------------------------------------ */

const mine = (e: CustomizationEvent, side: Side) => (e.actorType === 'organization') === (side === 'client');

function FileLink({ e, href }: { e: CustomizationEvent; href: (eventId: string) => string }) {
  if (!e.attachment) return null;
  return (
    <a className={s.file} href={href(e.id)} target="_blank" rel="noreferrer">
      <FileText size={16} aria-hidden="true" />
      <span className={s.fileName}>{e.attachment.name}</span>
      <span className={s.fileSize}>{formatSize(e.attachment.size)}</span>
      <Download size={14} aria-hidden="true" />
    </a>
  );
}

export function MessageThread({ events, side, href, empty }: { events: CustomizationEvent[]; side: Side; href: (eventId: string) => string; empty: string }) {
  const messages = events.filter(isMessage);
  if (!messages.length) return <EmptyState icon={MessageSquare} title="No messages yet" message={empty} />;
  return (
    <ol className={s.thread}>
      {messages.map((e) => (
        <li key={e.id} className={`${s.message} ${mine(e, side) ? s.messageMine : ''} ${e.visibility === 'internal' ? s.messageInternal : ''}`}>
          <div className={s.messageMeta}><strong>{e.actor || 'System'}</strong><span>{formatMoment(e.createdAt)}</span></div>
          <div className={s.bubble}>
            {e.body && <div className={s.bubbleText}>{e.body}</div>}
            <FileLink e={e} href={href} />
          </div>
        </li>
      ))}
    </ol>
  );
}

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** A button that opens the file picker, instead of the browser's bare file input. */
export function FilePicker({ label, multiple = false, disabled, loading, onFiles, onError }: { label: string; multiple?: boolean; disabled?: boolean; loading?: boolean; onFiles: (files: File[]) => void; onError: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple={multiple}
        hidden
        aria-label={label}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = ''; // so the same file can be picked again
          const big = files.find((f) => f.size > MAX_FILE_BYTES);
          if (big) onError(`${big.name} is larger than 20 MB.`);
          const ok = files.filter((f) => f.size <= MAX_FILE_BYTES);
          if (ok.length) onFiles(ok);
        }}
      />
      <CommonButton variant="outlined" leadingIcon={<Paperclip />} onClick={() => input.current?.click()} disabled={disabled} loading={loading}>{label}</CommonButton>
    </>
  );
}

/** Files picked but not sent yet, each removable. */
export function PickedFiles({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  if (!files.length) return null;
  return (
    <ul className={s.picked}>
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className={s.file}>
          <FileText size={16} aria-hidden="true" />
          <span className={s.fileName}>{f.name}</span>
          <span className={s.fileSize}>{formatSize(f.size)}</span>
          <button type="button" className={s.fileRemove} onClick={() => onRemove(i)} aria-label={`Remove ${f.name}`}><XCircle size={15} /></button>
        </li>
      ))}
    </ul>
  );
}

/** Write a message, optionally with one file. `onSend` resolves to true once it is saved; only then is the text cleared. */
export function MessageComposer({ label, placeholder, sendLabel, note, internal = false, busy, onSend, onError }: {
  label: string;
  placeholder: string;
  sendLabel: string;
  /** Who will read it. */
  note: string;
  internal?: boolean;
  busy: boolean;
  onSend: (form: FormData) => Promise<boolean>;
  onError: (message: string) => void;
}) {
  const id = useId();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const form = new FormData();
    form.set('body', body);
    form.set('visibility', internal ? 'internal' : 'client');
    if (files[0]) form.set('file', files[0]);
    if (await onSend(form)) {
      setBody('');
      setFiles([]);
    }
  }
  return (
    <form className={`${s.composer} ${internal ? s.composerInternal : ''}`} onSubmit={submit}>
      <label htmlFor={id} className={s.label}>{label}</label>
      <textarea id={id} className={s.input} rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={placeholder} />
      <PickedFiles files={files} onRemove={() => setFiles([])} />
      <div className={s.composerFoot}>
        <span className={s.muted}>{note}</span>
        <div className={s.row}>
          <FilePicker label={files.length ? 'Change file' : 'Attach file'} disabled={busy} onFiles={(f) => setFiles(f.slice(0, 1))} onError={onError} />
          <CommonButton type="submit" variant="primary" leadingIcon={<Send />} loading={busy} disabled={!body.trim() && !files.length}>{sendLabel}</CommonButton>
        </div>
      </div>
    </form>
  );
}

/* ------------------------------------- files ------------------------------------- */

export function FileList({ events, side, href, empty, action }: { events: CustomizationEvent[]; side: Side; href: (eventId: string) => string; empty: string; action?: ReactNode }) {
  const files = events.filter((e) => e.attachment);
  if (!files.length) return <EmptyState icon={FolderOpen} title="No files yet" message={empty} action={action} />;
  return (
    <ul className={s.files}>
      {files.map((e) => (
        <li key={e.id}>
          <span className={s.filesIcon} aria-hidden="true"><FileText size={18} /></span>
          <div className={s.filesMain}>
            <strong>{e.attachment!.name}</strong>
            <span className={s.muted}>{formatSize(e.attachment!.size)} · {e.actor || 'System'} · {formatMoment(e.createdAt)}</span>
          </div>
          {side === 'platform' && <Audience visibility={e.visibility} />}
          <CommonButton href={href(e.id)} native target="_blank" rel="noreferrer" variant="outlined" size="sm" leadingIcon={<Download />} aria-label={`Open ${e.attachment!.name}`}>Open</CommonButton>
        </li>
      ))}
    </ul>
  );
}

/** Platform only: whether the client can see something. */
export function Audience({ visibility }: { visibility: CustomizationEvent['visibility'] }) {
  return <span className={`${s.audience} ${visibility === 'client' ? s.audienceClient : ''}`}>{visibility === 'client' ? 'Client sees this' : 'Internal'}</span>;
}

/* ------------------------------------ history ------------------------------------ */

/** Newest first. The organization's history leaves messages to the Messages tab; the Platform's is complete. */
export function HistoryList({ events, side }: { events: CustomizationEvent[]; side: Side }) {
  const rows = events.filter((e) => side === 'platform' || !isMessage(e)).reverse();
  if (!rows.length) return <EmptyState icon={History} title="Nothing has happened yet" />;
  return (
    <ol className={s.history}>
      {rows.map((e) => {
        const title = historyTitle(e, side);
        const body = e.body.trim();
        return (
          <li key={e.id}>
            <span className={s.historyDot} aria-hidden="true" />
            <div className={s.historyMain}>
              <div className={s.historyTitle}><strong>{title}</strong>{side === 'platform' && <Audience visibility={e.visibility} />}</div>
              {body && body.replace(/\.$/, '') !== title && <div className={s.historyBody}>{body}</div>}
              {e.attachment && <div className={s.historyBody}>{e.attachment.name}</div>}
              <span className={s.muted}>{side === 'platform' && e.actorType === 'organization' ? `${e.actor} (client)` : e.actor || 'System'} · {formatMoment(e.createdAt)}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
