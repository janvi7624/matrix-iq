'use client';

import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import { isTermIncluded, stripTermNumber, type QuotationTermsChoice } from '@/lib/quotationTerms';
import s from './quotationTerms.module.css';

interface Props {
  /** The standard terms in effect (Application Configuration, else built-in). */
  standard: string[];
  value: QuotationTermsChoice;
  onChange: (next: QuotationTermsChoice) => void;
  /** When set, the delivery / warranty lines show the per-quotation wording instead. */
  deliveryPeriod?: string;
  warrantyTerms?: string;
}

/**
 * Terms & Conditions as a simple tick-list: every ticked line is printed on
 * the PDF, an un-ticked line is left out. The rep's own terms sit in the same
 * list, with the same tick, under "Your own terms".
 */
export default function QuotationTermsPicker({ standard, value, onChange, deliveryPeriod, warrantyTerms }: Props) {
  const [draft, setDraft] = useState('');

  const terms = standard.map(stripTermNumber);
  const includedCount = terms.filter((t) => isTermIncluded(value, t)).length + value.custom.filter((c) => c.included).length;
  const totalCount = terms.length + value.custom.length;

  const shown = (t: string) => {
    if (deliveryPeriod?.trim() && /delivery period/i.test(t)) return `Standard delivery period: ${deliveryPeriod.trim()} from the date of order. Installation after delivery.`;
    if (warrantyTerms?.trim() && /warranty/i.test(t)) return warrantyTerms.trim();
    return t;
  };

  function toggleStandard(t: string) {
    const key = t.toLowerCase();
    const excluded = isTermIncluded(value, t) ? [...value.excluded, t] : value.excluded.filter((e) => e.toLowerCase() !== key);
    onChange({ ...value, excluded });
  }
  const setAllStandard = (on: boolean) => onChange({ ...value, excluded: on ? [] : [...terms] });

  function addCustom() {
    const text = draft.trim();
    if (!text) return;
    onChange({ ...value, custom: [...value.custom, { text, included: true }] });
    setDraft('');
  }
  const patchCustom = (i: number, patch: Partial<{ text: string; included: boolean }>) =>
    onChange({ ...value, custom: value.custom.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const removeCustom = (i: number) => onChange({ ...value, custom: value.custom.filter((_, j) => j !== i) });

  return (
    <div className={s.wrap}>
      <div className={s.head}>
        <div>
          <div className={s.title}>Terms &amp; Conditions</div>
          <div className={s.help}>
            <strong>Ticked = printed on the PDF.</strong> Un-tick any line that does not fit this quotation. {includedCount} of {totalCount} will be printed.
          </div>
        </div>
        <div className={s.headBtns}>
          <CommonButton variant="link" size="sm" onClick={() => setAllStandard(true)}>Tick all</CommonButton>
          <CommonButton variant="link" size="sm" onClick={() => setAllStandard(false)}>Un-tick all</CommonButton>
        </div>
      </div>

      <div className={s.groupLabel}>Standard terms</div>
      <ul className={s.list}>
        {terms.map((t) => {
          const on = isTermIncluded(value, t);
          return (
            <li key={t}>
              <label className={`${s.item} ${on ? s.on : s.off}`}>
                <input type="checkbox" checked={on} onChange={() => toggleStandard(t)} />
                <span className={s.box} aria-hidden="true">{on && <Check size={13} strokeWidth={3} />}</span>
                <span className={s.text}>{shown(t)}</span>
              </label>
            </li>
          );
        })}
      </ul>

      <div className={s.groupLabel}>Your own terms (optional)</div>
      {value.custom.length > 0 && (
        <ul className={s.list}>
          {value.custom.map((c, i) => (
            <li key={i} className={`${s.item} ${s.customItem} ${c.included ? s.on : s.off}`}>
              <label className={s.boxLabel}>
                <input type="checkbox" checked={c.included} onChange={() => patchCustom(i, { included: !c.included })} aria-label="Print this term" />
                <span className={s.box} aria-hidden="true">{c.included && <Check size={13} strokeWidth={3} />}</span>
              </label>
              <input className={s.customInput} value={c.text} onChange={(e) => patchCustom(i, { text: e.target.value })} aria-label="Term text" />
              <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<Trash2 size={14} />} aria-label="Delete this term" title="Delete this term" onClick={() => removeCustom(i)} />
            </li>
          ))}
        </ul>
      )}
      <div className={s.addRow}>
        <input
          className={s.customInput}
          placeholder="Type a new term, e.g. “50% advance, 50% on delivery”, then press Add"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <CommonButton variant="secondary" size="sm" leadingIcon={<Plus size={14} />} disabled={!draft.trim()} onClick={addCustom}>Add</CommonButton>
      </div>
    </div>
  );
}
