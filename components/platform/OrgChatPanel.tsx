'use client';

import { useMemo, useState } from 'react';
import { LayoutGrid, MessageCircle } from 'lucide-react';
import { useToast } from '@/components/ui/ToastProvider';
import { CHAT_MODULE_GROUPS } from '@/lib/chat/screens';
import type { ScreenSection } from '@/lib/platform/screenPlan';
import type { OrgChat, OrgChatPatch } from '@/lib/platform/orgChat';
import ScreenSections from './ScreenSections';
import { Section } from './ui';
import styles from './platform.module.css';
import s from './orgChat.module.css';

// Organization → Chatbot: switch its staff chatbot on or off and choose what
// it may look up. Each switch saves at once
// (PATCH /api/platform/organizations/<id>/chatbot).

const SECTIONS: ScreenSection[] = CHAT_MODULE_GROUPS.map((g) => ({
  label: g.title,
  items: g.rows.map((r) => ({ key: r.key, label: r.label, note: r.help, moduleKey: 'chatbot', requires: [], tabs: [] }))
}));

function status(chat: OrgChat, orgName: string): { badge: string; tone: string; text: string } {
  if (!chat.enabled) return { badge: 'Off', tone: '', text: `Nobody at ${orgName} sees the chat button.` };
  if (!chat.buttonShown) return { badge: 'On, but hidden', tone: styles.badge_suspended, text: 'Turn on at least one module below. Until then the chat button stays hidden.' };
  if (chat.builtIn)
    return {
      badge: 'On, without AI',
      tone: styles.badge_active,
      text: `Staff get built-in answers, and nothing is sent to an AI company. For AI answers, an admin of ${orgName} sets up a provider and a daily limit in their AI Settings.`
    };
  return { badge: 'On, with AI', tone: styles.badge_active, text: `AI answers are on. The provider and spend limit are set by ${orgName}’s own admins.` };
}

export default function OrgChatPanel({ orgId, orgName, initial, canEdit }: { orgId: string; orgName: string; initial: OrgChat; canEdit: boolean }) {
  const toast = useToast();
  const [chat, setChat] = useState(initial);
  const [saving, setSaving] = useState(false);
  const on = useMemo(() => new Set(Object.entries(chat.modules).filter(([, v]) => v).map(([k]) => k)), [chat.modules]);
  const now = status(chat, orgName);

  async function save(patch: OrgChatPatch, done: string) {
    setSaving(true);
    try {
      const response = await fetch(`/api/platform/organizations/${orgId}/chatbot`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error();
      setChat(data as OrgChat);
      toast.success(done);
    } catch {
      toast.error('Could not save. Nothing was changed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Section title="Staff chatbot" icon={MessageCircle} description={`Only for ${orgName}. Each person sees only ${orgName}’s records, and only what they can already open themselves.`}>
        <div className={s.row}>
          <div className={s.text}>
            <span className={`${styles.badge} ${now.tone} ${s.badge}`}>{now.badge}</span>
            <p role="status">{now.text}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={chat.enabled}
            aria-label={`Chatbot for ${orgName}`}
            disabled={!canEdit || saving}
            className={`${styles.switch} ${chat.enabled ? styles.switchOn : ''} ${s.switch}`}
            onClick={() => save({ userEnabled: !chat.enabled }, chat.enabled ? `Chatbot turned off for ${orgName}.` : `Chatbot turned on for ${orgName}.`)}
          >
            <span className={styles.switchKnob} />
          </button>
        </div>
        {!canEdit && <p className={styles.hint}>Only platform owners and admins can change this, and deleted organizations are read-only.</p>}
      </Section>

      <Section title="What it may look up" icon={LayoutGrid} description="A module the organization doesn’t have, or a person can’t open, stays closed to them here too.">
        <ScreenSections
          sections={SECTIONS}
          on={on}
          disabled={!canEdit || saving}
          onSwitch={(keys, turnOn, label) => save({ modules: Object.fromEntries(keys.map((k) => [k, turnOn])) }, `${label} turned ${turnOn ? 'on' : 'off'}.`)}
        />
      </Section>
    </>
  );
}
