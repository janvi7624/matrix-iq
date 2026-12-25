'use client';

import { useEffect, useState } from 'react';
import { Sparkles, Phone } from 'lucide-react';
import Modal, { ModalOkButton } from './ui/Modal';
import LeadAiPanel from './LeadAiPanel';
import styles from './dashboard.module.css';

// "Today's calls" — the viewer's hottest AI-scored leads with the next step,
// so the day starts from the AI instead of the AI being a button nobody opens.

interface Item {
  leadId: string;
  name: string;
  company: string;
  mobile: string;
  band: string;
  score: number;
  nextAction: string;
  callbackAt: string;
  overdue?: boolean;
  repliedToday?: boolean;
}

interface Stale { leadId: string; name: string; owner: string; days: number; mobile: string }

interface Leaderboard { top: { name: string; count: number; isMe: boolean }[]; mine: number }

const BAND_COLOR: Record<string, string> = { hot: '#dc2626', warm: '#d97706' };

export default function AiTodayCallsWidget() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [open, setOpen] = useState<Item | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [stale, setStale] = useState<Stale[]>([]);

  useEffect(() => {
    let alive = true;
    fetch('/api/ai/today')
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => {
        if (!alive) return;
        setItems(Array.isArray(d.items) ? d.items : []);
        setBoard(d.leaderboard || null);
        setStale(Array.isArray(d.stale) ? d.stale : []);
      })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, []);

  if (!items || (items.length === 0 && !board?.top.length && !stale.length)) return null;

  return (
    <>
      {items.length > 0 && (<>
      <div className={styles.sectionHeading} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Sparkles size={16} /> Today&apos;s calls — AI picks
      </div>
      <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
        {items.map((it) => (
          <div
            key={it.leadId}
            style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', border: '1px solid var(--mx-border, #e5e7eb)', borderRadius: 8, padding: '8px 12px' }}
          >
            <span style={{ background: BAND_COLOR[it.band] || '#6b7280', color: '#fff', borderRadius: 999, padding: '2px 10px', fontSize: 11, fontWeight: 700 }}>
              {it.band.toUpperCase()} {it.score}
            </span>
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                {it.name}{it.company && it.company !== it.name ? ` · ${it.company}` : ''}
              </div>
              {it.repliedToday && <div style={{ fontSize: 12, color: '#16a34a', fontWeight: 600 }}>✓ Replied</div>}
              {it.overdue && <div style={{ fontSize: 12, color: '#dc2626', fontWeight: 600 }}>⏰ Callback due {it.callbackAt}</div>}
              {it.nextAction && <div style={{ fontSize: 12, opacity: 0.8 }}>{it.nextAction}</div>}
            </div>
            {it.mobile && (
              <a href={`tel:${it.mobile}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                <Phone size={13} /> Call
              </a>
            )}
            <button type="button" onClick={() => setOpen(it)} style={{ fontSize: 13, cursor: 'pointer' }}>
              Open AI
            </button>
          </div>
        ))}
      </div>
      </>)}

      {stale.length > 0 && (
        <div style={{ fontSize: 13, marginBottom: 16, border: '1px solid #fecaca', background: 'rgba(220,38,38,0.04)', borderRadius: 8, padding: '8px 12px' }}>
          <strong>🚩 Hot leads not followed up (2+ days)</strong>
          {stale.map((s) => (
            <div key={s.leadId} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
              <span style={{ flex: 1, minWidth: 160 }}>
                {s.name} · <span style={{ opacity: 0.75 }}>{s.owner} · {s.days}d</span>
              </span>
              <button type="button" onClick={() => setOpen({ leadId: s.leadId, name: s.name, company: '', mobile: s.mobile, band: 'hot', score: 0, nextAction: '', callbackAt: '' })} style={{ fontSize: 13, cursor: 'pointer' }}>
                Open AI
              </button>
            </div>
          ))}
        </div>
      )}

      {board && board.top.length > 0 && (
        <div style={{ fontSize: 13, marginBottom: 16, border: '1px solid var(--mx-border, #e5e7eb)', borderRadius: 8, padding: '8px 12px' }}>
          <strong>🏆 AI leaderboard this week</strong> · you: {board.mine} lead{board.mine === 1 ? '' : 's'} analysed
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 4 }}>
            {board.top.map((p, i) => (
              <span key={p.name + i} style={{ fontWeight: p.isMe ? 700 : 400 }}>
                {['🥇', '🥈', '🥉'][i] || `${i + 1}.`} {p.name} ({p.count})
              </span>
            ))}
          </div>
        </div>
      )}

      {open && (
        <Modal
          title={`AI Analyse — ${open.name}`}
          ariaLabel="AI Analyse"
          size="wide"
          onClose={() => setOpen(null)}
          footer={<ModalOkButton onClick={() => setOpen(null)}>Close</ModalOkButton>}
        >
          <LeadAiPanel key={open.leadId} leadId={open.leadId} mobile={open.mobile} showHeading={false} />
        </Modal>
      )}
    </>
  );
}
