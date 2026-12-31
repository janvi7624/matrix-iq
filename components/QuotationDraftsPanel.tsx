'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { FileClock, Trash2 } from 'lucide-react';
import { draftKey, draftsVersion, formatDraftTime, listDrafts, removeDraft, subscribeDrafts } from '@/lib/formDraft';
import { QUOTATION_DRAFT_FORM, QuotationDraft, quotationDraftHref, quotationDraftSummary, quotationDraftTitle } from '@/lib/quotationDraft';
import CommonButton from './ui/CommonButton';
import { useConfirm } from './ui/ConfirmDialog';
import s from './formDraft.module.css';

/** Quotations started on this computer and never saved. Draws nothing when there are none. */
export default function QuotationDraftsPanel({ userId, openSlot }: { userId: string; openSlot?: string }) {
  const confirm = useConfirm();
  // -1 on the server and while hydrating: the drafts only exist in the browser.
  const version = useSyncExternalStore(subscribeDrafts, draftsVersion, () => -1);
  const drafts = useMemo(
    () => (version < 0 ? [] : listDrafts<QuotationDraft>(userId, QUOTATION_DRAFT_FORM).filter((d) => d.slot !== openSlot)),
    [version, userId, openSlot]
  );
  if (!drafts.length) return null;

  async function remove(slot: string, title: string) {
    const ok = await confirm({ title: 'Delete this draft?', message: `“${title}” has not been saved as a quotation, so it cannot be brought back.`, confirmLabel: 'Delete draft' });
    if (ok) removeDraft(draftKey(userId, QUOTATION_DRAFT_FORM, slot));
  }

  return (
    <section className={s.panel} aria-label="Unfinished quotation drafts">
      <div className={s.panelHead}>
        <FileClock size={17} aria-hidden="true" /> Unfinished drafts
        <span className={s.muted}>Auto-saved on this computer, not sent to anyone</span>
      </div>
      <ul className={s.list}>
        {drafts.map((draft) => {
          const title = quotationDraftTitle(draft.data);
          return (
            <li key={draft.slot} className={s.row}>
              <span className={s.rowText}>
                <strong>{title}</strong>
                <span className={s.muted}>{quotationDraftSummary(draft.data)} · saved {formatDraftTime(draft.at)}</span>
              </span>
              <CommonButton size="sm" variant="primary" href={quotationDraftHref(draft.slot)}>Continue</CommonButton>
              <CommonButton size="sm" variant="ghost" iconOnly leadingIcon={<Trash2 />} aria-label={`Delete draft ${title}`} title="Delete draft" onClick={() => remove(draft.slot, title)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
