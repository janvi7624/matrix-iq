'use client';

import { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, Copy, Check, AlertTriangle, MessageSquare, Mail, Phone, Globe, FileText } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import Textarea from './ui/Textarea';
import styles from './leadAiPanel.module.css';

// AI Assistant section inside the lead details popup: log what the customer
// said, run the analysis, read the score / next step / draft reply. Nothing
// here contacts the customer — the reply is a draft for the salesperson.

interface Interaction {
  id: string;
  channel: string;
  direction: string;
  body: string;
  author?: string;
  occurred_at?: string;
}

interface Reason { rule_key: string; label: string; points: number; matched_value?: string; source_quote?: string }

interface Analysis {
  band: string;
  score: number;
  reasons: Reason[];
  handoffRequired: boolean;
  handoffReason: string;
  summary: string;
  intent: string;
  nextBestAction: string;
  suggestedReply: string;
  analyzedAt?: string | null;
}

const CHANNELS = [
  { value: 'whatsapp', label: 'WhatsApp', icon: MessageSquare },
  { value: 'email', label: 'Email', icon: Mail },
  { value: 'call', label: 'Call notes', icon: Phone },
  { value: 'web_form', label: 'Web form', icon: Globe },
  { value: 'manual_paste', label: 'Other', icon: FileText }
];

const BAND_COLOR: Record<string, string> = {
  hot: '#dc2626',
  warm: '#d97706',
  cold: '#2563eb',
  unqualified: '#6b7280'
};

const INTENT_LABEL: Record<string, string> = {
  demo_request: 'Demo request',
  price_request: 'Price request',
  enquiry: 'General enquiry',
  support: 'Support',
  spam: 'Spam'
};

async function readError(response: Response): Promise<string> {
  const data = await response.json().catch(() => null);
  return (data && (data.detail || data.error)) || `Request failed (${response.status})`;
}

/** wa.me needs the number with country code, digits only. 10 digits = India. */
function whatsappUrl(mobile: string, text: string): string {
  let digits = (mobile || '').replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : '';
}

export default function LeadAiPanel({ leadId, showHeading = true, mobile = '' }: { leadId: string; showHeading?: boolean; mobile?: string }) {
  const [items, setItems] = useState<Interaction[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [channel, setChannel] = useState('whatsapp');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch(`/api/ai/leads/${leadId}/interactions`).then((r) => (r.ok ? r.json() : [])),
      fetch(`/api/ai/leads/${leadId}/analyze`).then((r) => (r.ok ? r.json() : null))
    ])
      .then(([list, saved]) => {
        if (!alive) return;
        setItems(Array.isArray(list) ? list : []);
        const savedAnalysis = saved && typeof saved === 'object' && 'band' in saved ? (saved as Analysis) : null;
        setAnalysis(savedAnalysis);
        // Auto-analyze: a conversation with no result yet is analysed on open.
        if (!savedAnalysis && Array.isArray(list) && list.length) void analyzeRef.current();
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [leadId]);

  async function addConversation() {
    if (!text.trim()) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/ai/leads/${leadId}/interactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, direction: 'inbound', author: 'Customer', body: text.trim() })
      });
      if (!response.ok) throw new Error(await readError(response));
      const created = (await response.json()) as Interaction;
      setItems((prev) => [...prev, created]);
      setText('');
      // Auto-analyze: every new message refreshes the score — no button needed.
      void analyze();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the conversation.');
    } finally {
      setSaving(false);
    }
  }

  async function analyze() {
    setAnalyzing(true);
    setError('');
    try {
      const response = await fetch(`/api/ai/leads/${leadId}/analyze`, { method: 'POST' });
      if (!response.ok) throw new Error(await readError(response));
      setAnalysis((await response.json()) as Analysis);
      setReplyMarked(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  }

  // Screenshot → text (WhatsApp chats are usually screenshots). Runs in the
  // browser with the same OCR the business-card scanner uses.
  const [ocrPct, setOcrPct] = useState<number | null>(null);
  async function readScreenshot(file: File | Blob) {
    setError('');
    setOcrPct(0);
    try {
      const Tesseract = await import('tesseract.js');
      const result = await Tesseract.recognize(file, 'eng', {
        logger: (m: { status: string; progress: number }) => {
          if (m.status === 'recognizing text') setOcrPct(Math.round(m.progress * 100));
        }
      });
      const found = result.data.text.trim();
      if (!found) throw new Error('No text found in that image.');
      setText((prev) => (prev ? `${prev}\n${found}` : found));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the screenshot.');
    } finally {
      setOcrPct(null);
    }
  }
  function onPasteImage(e: React.ClipboardEvent) {
    const img = Array.from(e.clipboardData.items).find((i) => i.type.startsWith('image/'))?.getAsFile();
    if (img) {
      e.preventDefault();
      void readScreenshot(img);
    }
  }

  // What happened to the draft — feeds "touched" for the manager view.
  const [replyMarked, setReplyMarked] = useState(false);
  async function markReply(outcome: 'sent' | 'edited' | 'ignored') {
    if (replyMarked) return;
    const r = await fetch(`/api/ai/leads/${leadId}/reply-outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcome })
    }).catch(() => null);
    if (r?.ok) setReplyMarked(true);
  }

  const analyzeRef = useRef(analyze);
  analyzeRef.current = analyze;

  async function copyReply() {
    if (!analysis?.suggestedReply) return;
    try {
      await navigator.clipboard.writeText(analysis.suggestedReply);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the text is still visible to select */
    }
  }

  const channelLabel = (v: string) => CHANNELS.find((c) => c.value === v)?.label || v;

  return (
    <section className={styles.panel}>
      {showHeading && (
        <h3 className={styles.heading}>
          <Sparkles size={18} aria-hidden /> AI Assistant
        </h3>
      )}

      {/* Step 1 — conversation */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.step}>1</span>
          <div>
            <div className={styles.cardTitle}>Add what the customer said</div>
            <div className={styles.cardHint}>Paste a WhatsApp chat, email or your call notes. Add as many messages as you have.</div>
          </div>
          <span className={styles.count}>{items.length} logged</span>
        </div>

        {items.length > 0 && (
          <ul className={styles.thread}>
            {items.map((m) => (
              <li key={m.id} className={styles.message}>
                <div className={styles.messageMeta}>
                  <span className={styles.channelTag}>{channelLabel(m.channel)}</span>
                  {m.occurred_at && <span>{new Date(m.occurred_at).toLocaleString()}</span>}
                </div>
                <div className={styles.messageBody}>{m.body}</div>
              </li>
            ))}
          </ul>
        )}

        <div className={styles.channelRow} role="group" aria-label="Where did this message come from?">
          {CHANNELS.map((c) => {
            const Icon = c.icon;
            return (
              <CommonChip
                key={c.value}
                size="sm"
                selected={channel === c.value}
                disabled={saving}
                onClick={() => setChannel(c.value)}
                label={<span className={styles.chipLabel}><Icon size={13} aria-hidden /> {c.label}</span>}
              />
            );
          })}
        </div>
        <Textarea
          className={styles.textarea}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder={`Paste the customer's ${channel === 'call' ? 'call notes' : channelLabel(channel)} message here… (or paste a screenshot)`}
          disabled={saving || ocrPct !== null}
          onPaste={onPasteImage}
        />
        <div className={styles.actions}>
          <label style={{ fontSize: 13, cursor: 'pointer', alignSelf: 'center' }}>
            {ocrPct !== null ? `Reading screenshot… ${ocrPct}%` : '📷 Upload screenshot'}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={ocrPct !== null}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void readScreenshot(f); e.target.value = ''; }}
            />
          </label>
          <CommonButton variant="secondary" leadingIcon={<Send size={15} />} onClick={addConversation} disabled={saving || !text.trim()} loading={saving}>
            {saving ? 'Saving…' : 'Add message'}
          </CommonButton>
        </div>
      </div>

      {/* Step 2 — analyse */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.step}>2</span>
          <div>
            <div className={styles.cardTitle}>Let AI read it</div>
            <div className={styles.cardHint}>
              {items.length === 0 ? 'Add at least one message above first.' : 'Get a lead score, the next step and a draft reply. Nothing is sent to the customer.'}
            </div>
          </div>
          <CommonButton
            variant="primary"
            leadingIcon={<Sparkles size={15} />}
            onClick={analyze}
            disabled={analyzing || items.length === 0}
            loading={analyzing}
          >
            {analyzing ? 'Analysing… (up to 30s)' : analysis ? 'Analyse again' : 'Analyse with AI'}
          </CommonButton>
        </div>

        {error && (
          <p className={styles.error} role="alert">
            <AlertTriangle size={15} aria-hidden /> {error}
          </p>
        )}

        {analysis && (
          <div className={styles.result}>
            <div className={styles.resultTop}>
              <span className={styles.band} style={{ background: BAND_COLOR[analysis.band] || '#6b7280' }}>{analysis.band || '—'}</span>
              <span className={styles.score}>Score <strong>{analysis.score}</strong></span>
              {analysis.intent && <span className={styles.intent}>{INTENT_LABEL[analysis.intent] || analysis.intent}</span>}
              {analysis.analyzedAt && <span className={styles.when}>{new Date(analysis.analyzedAt).toLocaleString()}</span>}
            </div>

            {analysis.handoffRequired && (
              <p className={styles.handoff}>
                <AlertTriangle size={15} aria-hidden />
                <span><strong>Needs a human check:</strong> {analysis.handoffReason}</span>
              </p>
            )}

            {analysis.summary && (
              <div className={styles.block}>
                <h4>Summary</h4>
                <p>{analysis.summary}</p>
              </div>
            )}

            {analysis.nextBestAction && (
              <div className={`${styles.block} ${styles.nextStep}`}>
                <h4>Next step</h4>
                <p>{analysis.nextBestAction}</p>
              </div>
            )}

            {analysis.reasons?.length > 0 && (
              <div className={styles.block}>
                <h4>Why this score</h4>
                <ul className={styles.reasons}>
                  {analysis.reasons.map((r) => (
                    <li key={r.rule_key}>
                      <span className={r.points < 0 ? styles.minus : styles.plus}>{r.points > 0 ? `+${r.points}` : r.points}</span>
                      <span>
                        {r.label}
                        {r.source_quote ? <span className={styles.quote}> — “{r.source_quote}”</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {analysis.suggestedReply && (
              <div className={styles.block}>
                <div className={styles.replyHead}>
                  <h4>Draft reply</h4>
                  <CommonButton size="sm" variant="ghost" leadingIcon={copied ? <Check size={13} /> : <Copy size={13} />} onClick={copyReply}>
                    {copied ? 'Copied' : 'Copy'}
                  </CommonButton>
                  <CommonButton size="sm" variant="ghost" leadingIcon={<Check size={13} />} onClick={() => void markReply('sent')} disabled={replyMarked}>
                    {replyMarked ? 'Reply sent ✓' : 'Mark reply sent'}
                  </CommonButton>
                  {whatsappUrl(mobile, analysis.suggestedReply) && (
                    <a
                      href={whatsappUrl(mobile, analysis.suggestedReply)}
                      onClick={() => void markReply('sent')}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 13, fontWeight: 600, color: '#16a34a', textDecoration: 'none' }}
                    >
                      Send on WhatsApp
                    </a>
                  )}
                </div>
                <p className={styles.reply}>{analysis.suggestedReply}</p>
                <p className={styles.note}>Not sent to the customer. Review it, then send it yourself.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
