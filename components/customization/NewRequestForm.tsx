'use client';

import { FormEvent, useState } from 'react';
import { Blocks, CircleHelp, FileBarChart, GitBranch, LayoutDashboard, Plug, Send, TextCursorInput, type LucideIcon } from 'lucide-react';
import ChoiceCards, { StepLabel, type ChoiceOption } from '@/components/ui/ChoiceCards';
import CommonButton from '@/components/ui/CommonButton';
import { CommonChipGroup } from '@/components/ui/CommonChip';
import PageBackButton from '@/components/ui/PageBackButton';
import { useToast } from '@/components/ui/ToastProvider';
import { CUSTOMIZATION_CATEGORIES, CUSTOMIZATION_PRIORITIES, type ClientCustomizationView, type CustomizationPriority } from '@/lib/platform/customizationRules';
import { FilePicker, PickedFiles } from './parts';
import s from './customization.module.css';

// "New request" for an organization: what kind, what is needed, how soon, and
// any documents. The documents are attached to the request once it exists.

type Category = (typeof CUSTOMIZATION_CATEGORIES)[number];

const KINDS: Record<Category, { hint: string; icon: LucideIcon; title: string }> = {
  Module: { hint: 'A new section of the app', icon: Blocks, title: 'Asset management for our field team' },
  Workflow: { hint: 'Approvals or automatic steps', icon: GitBranch, title: 'Two-level approval for purchase requests' },
  Report: { hint: 'A list or export you need', icon: FileBarChart, title: 'Monthly site visit report by region' },
  Dashboard: { hint: 'Numbers and charts at a glance', icon: LayoutDashboard, title: 'Sales dashboard for branch managers' },
  Fields: { hint: 'Extra details on a screen you use', icon: TextCursorInput, title: 'Warranty end date on projects' },
  Integration: { hint: 'Connect another system', icon: Plug, title: 'Send invoices to Tally' },
  Other: { hint: 'Something else', icon: CircleHelp, title: 'Describe it in a few words' }
};
const OPTIONS: ChoiceOption<Category>[] = CUSTOMIZATION_CATEGORIES.map((value) => ({ value, label: value, hint: KINDS[value].hint, icon: KINDS[value].icon }));
const PRIORITY_LABEL: Record<CustomizationPriority, string> = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };

export default function NewRequestForm({ onBack, onCreated }: { onBack: () => void; onCreated: (id: string) => Promise<void> }) {
  const toast = useToast();
  const [category, setCategory] = useState<Category>('Module');
  const [title, setTitle] = useState('');
  const [scope, setScope] = useState('');
  const [priority, setPriority] = useState<CustomizationPriority>('normal');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (title.trim().length < 3) return setError('Give your request a short title.');
    setBusy(true);
    setError('');
    let id = '';
    try {
      const response = await fetch('/api/admin/customizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, category, scope, priority }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Could not send the request.');
      id = (data.request as ClientCustomizationView).id;
    } catch (e) {
      setBusy(false);
      return setError(e instanceof TypeError ? 'Could not reach the server. Check your connection and try again.' : (e as Error).message);
    }
    // The request is saved from here on: a file that fails is reported, never a reason to send it all again.
    const failed: string[] = [];
    for (const file of files) {
      const form = new FormData();
      form.set('file', file);
      const ok = await fetch(`/api/admin/customizations/${id}/comments`, { method: 'POST', body: form }).then((r) => r.ok, () => false);
      if (!ok) failed.push(file.name);
    }
    toast.success('Request sent to NANTA TECH.');
    if (failed.length) toast.error(`Could not attach ${failed.join(', ')}. Add ${failed.length === 1 ? 'it' : 'them'} again under Files.`);
    await onCreated(id);
  }

  return (
    <form className={s.stack} onSubmit={submit} noValidate>
      <header className={s.detailHead}>
        <PageBackButton onBack={onBack} label="Back to all requests" />
        <div className={s.detailTitle}>
          <h2>New request</h2>
          <p className={s.muted}>Tell us what you need. We reply with a cost and a delivery date, and nothing is charged until you approve it.</p>
        </div>
      </header>

      <section className={s.card}>
        <ChoiceCards step={1} title="What do you need?" options={OPTIONS} value={category} onChange={setCategory} compact />
      </section>

      <section className={s.card}>
        <StepLabel step={2} done={title.trim().length >= 3 && !!scope.trim()} title="Describe it" />
        <div className={s.formField}>
          <label className={s.label} htmlFor="request-title">Title</label>
          <input id="request-title" className={s.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={category === 'Other' ? KINDS.Other.title : `For example: ${KINDS[category].title}`} aria-invalid={!!error && title.trim().length < 3} />
        </div>
        <div className={s.formField}>
          <label className={s.label} htmlFor="request-scope">Details</label>
          <p className={s.muted} id="request-scope-help">Who will use it? What should they enter or see? Does anyone approve it? The more you tell us, the faster we can reply.</p>
          <textarea id="request-scope" className={s.input} rows={7} value={scope} onChange={(e) => setScope(e.target.value)} aria-describedby="request-scope-help" />
        </div>
        <div className={s.formField}>
          <span className={s.label}>Documents or screenshots (optional)</span>
          <PickedFiles files={files} onRemove={(i) => setFiles((f) => f.filter((_, j) => j !== i))} />
          <div><FilePicker label="Attach files" multiple disabled={busy} onFiles={(picked) => setFiles((f) => [...f, ...picked].slice(0, 10))} onError={toast.error} /></div>
        </div>
      </section>

      <section className={s.card}>
        <StepLabel step={3} done title="How soon do you need it?" />
        <CommonChipGroup ariaLabel="Priority" value={priority} onChange={(v) => v && setPriority(v)} options={CUSTOMIZATION_PRIORITIES.map((value) => ({ value, label: PRIORITY_LABEL[value] }))} />
      </section>

      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.formActions}>
        <CommonButton variant="ghost" onClick={onBack} disabled={busy}>Cancel</CommonButton>
        <CommonButton type="submit" variant="primary" leadingIcon={<Send />} loading={busy} loadingLabel="Sending…">Send request</CommonButton>
      </div>
    </form>
  );
}
