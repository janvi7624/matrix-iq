'use client';

import { useEffect, useState } from 'react';
import { Sparkles, Send, Copy, AlertTriangle } from 'lucide-react';
import historyStyles from './quotationHistory.module.css';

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
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'call', label: 'Call notes' },
  { value: 'web_form', label: 'Web form' },
  { value: 'manual_paste', label: 'Other' }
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

export default function LeadAiPanel({ leadId }: { leadId: string }) {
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
        setAnalysis(saved && typeof saved === 'object' && 'band' in saved ? (saved as Analysis) : null);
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
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  }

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

  const box: React.CSSProperties = { border: '1px solid var(--mx-border, #e5e7eb)', borderRadius: 8, padding: 12, marginTop: 10 };

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--mx-border, #e5e7eb)', paddingTop: 14 }}>
      <h3 className={historyStyles.h3Flush} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Sparkles size={16} /> AI Assistant
      </h3>

      {/* Conversation */}
      <div style={box}>
        <strong style={{ fontSize: 13 }}>Conversation ({items.length})</strong>
        {items.length === 0 && (
          <p className={historyStyles.sub} style={{ margin: '6px 0 0' }}>
            Nothing logged yet. Paste what the customer said (WhatsApp chat, email, call notes) below.
          </p>
        )}
        {items.map((m) => (
          <div key={m.id} style={{ fontSize: 13, marginTop: 8, whiteSpace: 'pre-wrap' }}>
            <span style={{ fontSize: 11, opacity: 0.7 }}>
              {CHANNELS.find((c) => c.value === m.channel)?.label || m.channel}
              {m.occurred_at ? ` · ${new Date(m.occurred_at).toLocaleString()}` : ''}
            </span>
            <div>{m.body}</div>
          </div>
        ))}

        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <select value={channel} onChange={(e) => setChannel(e.target.value)} disabled={saving} aria-label="Channel">
            {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder="Paste the customer's message here…"
          style={{ width: '100%', marginTop: 8, boxSizing: 'border-box' }}
          disabled={saving}
        />
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <button type="button" className={historyStyles.button} onClick={addConversation} disabled={saving || !text.trim()}>
            <Send size={14} /> {saving ? 'Saving…' : 'Add to conversation'}
          </button>
          <button
            type="button"
            className={`${historyStyles.button} ${historyStyles.primary}`}
            onClick={analyze}
            disabled={analyzing || items.length === 0}
            title={items.length === 0 ? 'Add the conversation first' : ''}
          >
            <Sparkles size={14} /> {analyzing ? 'Analyzing… (up to 30s)' : analysis ? 'Analyze again' : 'Analyze with AI'}
          </button>
        </div>
      </div>

      {error && <p style={{ color: 'var(--mx-danger, #dc2626)', fontSize: 13, marginTop: 8 }}>{error}</p>}

      {/* Result */}
      {analysis && (
        <div style={box}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span
              style={{
                background: BAND_COLOR[analysis.band] || '#6b7280',
                color: '#fff',
                borderRadius: 999,
                padding: '2px 12px',
                fontWeight: 700,
                textTransform: 'uppercase',
                fontSize: 12
              }}
            >
              {analysis.band || '—'}
            </span>
            <span style={{ fontSize: 13 }}>Score <strong>{analysis.score}</strong></span>
            {analysis.intent && <span style={{ fontSize: 13 }}>· {INTENT_LABEL[analysis.intent] || analysis.intent}</span>}
            {analysis.analyzedAt && (
              <span style={{ fontSize: 11, opacity: 0.7 }}>· {new Date(analysis.analyzedAt).toLocaleString()}</span>
            )}
          </div>

          {analysis.handoffRequired && (
            <p style={{ display: 'flex', gap: 6, alignItems: 'flex-start', color: '#b45309', fontSize: 13, margin: '10px 0 0' }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span><strong>Needs a human check:</strong> {analysis.handoffReason}</span>
            </p>
          )}

          {analysis.summary && (
            <>
              <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Summary</h4>
              <p style={{ margin: 0, fontSize: 13 }}>{analysis.summary}</p>
            </>
          )}

          {analysis.reasons?.length > 0 && (
            <>
              <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Why this score</h4>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                {analysis.reasons.map((r) => (
                  <li key={r.rule_key}>
                    <strong style={{ color: r.points < 0 ? 'var(--mx-danger, #dc2626)' : 'var(--mx-success, #16a34a)' }}>
                      {r.points > 0 ? `+${r.points}` : r.points}
                    </strong>{' '}
                    {r.label}
                    {r.source_quote ? <span style={{ opacity: 0.7 }}> — “{r.source_quote}”</span> : null}
                  </li>
                ))}
              </ul>
            </>
          )}

          {analysis.nextBestAction && (
            <>
              <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Next step</h4>
              <p style={{ margin: 0, fontSize: 13 }}>{analysis.nextBestAction}</p>
            </>
          )}

          {analysis.suggestedReply && (
            <>
              <h4 style={{ margin: '12px 0 4px', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                Draft reply
                <button type="button" className={historyStyles.button} onClick={copyReply} style={{ padding: '2px 8px' }}>
                  <Copy size={12} /> {copied ? 'Copied' : 'Copy'}
                </button>
              </h4>
              <p style={{ margin: 0, fontSize: 13, whiteSpace: 'pre-wrap', background: 'var(--mx-surface-2, #f9fafb)', padding: 8, borderRadius: 6 }}>
                {analysis.suggestedReply}
              </p>
              <p className={historyStyles.sub} style={{ margin: '4px 0 0', fontSize: 11 }}>
                Not sent to the customer. Review it, then send it yourself.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
