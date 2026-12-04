import { describe, it, expect } from 'vitest';
import {
  DRAFT_STATUS,
  canSeeDraft,
  isDraftAdminRole,
  isDraftTransition,
  notificationsSuppressedRemark,
  notifiesOnSave,
  resolveDraftTransition,
  shouldNotify,
  wantsDraft,
  withSuppressionRemark
} from '../../lib/entryDraft';
import { resolveDraftExpenseFields, resolveExpenseFields } from '../../lib/adminExpenseFields';
import { parseMarketingRequestFields } from '../../lib/marketingRequestDraft';
import { marketingReminderBand } from '../../lib/marketingRequestReminder';
import { isMarketingRequestOverdue } from '../../lib/marketingRequestHelpers';

describe('wantsDraft / shouldNotify — request-body flags', () => {
  it('only an explicit draft flag makes a draft', () => {
    expect(wantsDraft({ draft: true })).toBe(true);
    expect(wantsDraft({ draft: 'true' })).toBe(true);
    expect(wantsDraft({})).toBe(false);
    expect(wantsDraft({ draft: false })).toBe(false);
    expect(wantsDraft({ draft: 'yes' })).toBe(false);
    expect(wantsDraft(null)).toBe(false);
  });

  it('notifies by default; only an explicit false suppresses', () => {
    expect(shouldNotify({})).toBe(true);
    expect(shouldNotify(null)).toBe(true);
    expect(shouldNotify({ notify: true })).toBe(true);
    expect(shouldNotify({ notify: undefined })).toBe(true);
    expect(shouldNotify({ notify: 'nope' })).toBe(true);
    expect(shouldNotify({ notify: false })).toBe(false);
    expect(shouldNotify({ notify: 'false' })).toBe(false);
    expect(shouldNotify({ notify: 0 })).toBe(false);
  });
});

describe('resolveDraftTransition', () => {
  it('a new entry is either a draft or an ordinary create', () => {
    expect(resolveDraftTransition(null, true)).toEqual({ ok: true, transition: 'create_draft' });
    expect(resolveDraftTransition(null, false)).toEqual({ ok: true, transition: 'create' });
  });

  it('a draft can be saved again or submitted', () => {
    expect(resolveDraftTransition({ isDraft: true }, true)).toEqual({ ok: true, transition: 'update_draft' });
    expect(resolveDraftTransition({ isDraft: true }, false)).toEqual({ ok: true, transition: 'submit_draft' });
  });

  it('a submitted entry is edited, and can never go back to being a draft', () => {
    expect(resolveDraftTransition({ isDraft: false }, false)).toEqual({ ok: true, transition: 'edit' });
    const back = resolveDraftTransition({ isDraft: false }, true);
    expect(back.ok).toBe(false);
  });
});

describe('notifiesOnSave', () => {
  it('drafts never notify, even when notify is requested', () => {
    expect(isDraftTransition('create_draft')).toBe(true);
    expect(isDraftTransition('update_draft')).toBe(true);
    expect(notifiesOnSave('create_draft', true)).toBe(false);
    expect(notifiesOnSave('update_draft', true)).toBe(false);
  });

  it('a submit or edit notifies unless "Don\'t notify" was ticked', () => {
    for (const t of ['create', 'submit_draft', 'edit'] as const) {
      expect(isDraftTransition(t)).toBe(false);
      expect(notifiesOnSave(t, true)).toBe(true);
      expect(notifiesOnSave(t, false)).toBe(false);
    }
  });
});

describe('suppression remark', () => {
  it('names who suppressed the notifications', () => {
    expect(notificationsSuppressedRemark('hardik.acharya')).toBe('notifications suppressed by hardik.acharya');
  });

  it('is appended only when notifications were actually skipped', () => {
    expect(withSuppressionRemark('Hotel — ₹4000', true, 'a.b')).toBe('Hotel — ₹4000');
    expect(withSuppressionRemark('Hotel — ₹4000', false, 'a.b')).toBe('Hotel — ₹4000 — notifications suppressed by a.b');
    expect(withSuppressionRemark('', false, 'a.b')).toBe('notifications suppressed by a.b');
  });
});

describe('canSeeDraft', () => {
  it('the author and admins see a draft; nobody else does', () => {
    expect(canSeeDraft({ username: 'Divya.S', role: 'sales' }, 'divya.s')).toBe(true);
    expect(canSeeDraft({ username: 'someone', role: 'admin' }, 'divya.s')).toBe(true);
    expect(canSeeDraft({ username: 'someone', role: 'superadmin' }, 'divya.s')).toBe(true);
    expect(canSeeDraft({ username: 'someone', role: 'hr' }, 'divya.s')).toBe(false);
    expect(canSeeDraft({ username: 'someone', role: 'accounts' }, 'divya.s')).toBe(false);
    expect(canSeeDraft({ username: '', role: 'hr' }, '')).toBe(false);
    expect(isDraftAdminRole('admin')).toBe(true);
    expect(isDraftAdminRole('hr')).toBe(false);
  });
});

describe('resolveDraftExpenseFields (Admin Expense drafts)', () => {
  const today = '2026-12-04';

  it('accepts a half-filled draft that the full rules would reject', () => {
    const body = { type: 'Hotel' };
    expect('error' in resolveExpenseFields(body)).toBe(true);
    expect(resolveDraftExpenseFields(body, today)).toEqual({ description: 'Hotel', from: '', to: '', resolvedDate: today, checkOut: null });
  });

  it('still requires a real expense type', () => {
    expect(resolveDraftExpenseFields({}, today)).toEqual({ error: 'Select an expense type to save a draft' });
    expect(resolveDraftExpenseFields({ type: 'Spaceship' }, today)).toEqual({ error: 'Select an expense type to save a draft' });
  });

  it('keeps what was filled in, by type', () => {
    expect(resolveDraftExpenseFields({ type: 'Flight Ticket', date: '2026-11-02', fromLocation: ' AMD ', checkOutDate: '2026-11-05' }, today))
      .toEqual({ description: 'Flight Ticket', from: 'AMD', to: '', resolvedDate: '2026-11-02', checkOut: '2026-11-05' });
    expect(resolveDraftExpenseFields({ type: 'Hotel', checkInDate: '2026-11-02', location: 'Pune' }, today))
      .toEqual({ description: 'Hotel', from: 'Pune', to: '', resolvedDate: '2026-11-02', checkOut: null });
    // A Bus ticket has no return leg, so a stray checkOutDate is dropped.
    expect(resolveDraftExpenseFields({ type: 'Bus Ticket', checkOutDate: '2026-11-05' }, today)).toMatchObject({ checkOut: null });
  });

  it('an unlabelled Other Expense draft is stored under the generic name', () => {
    expect(resolveDraftExpenseFields({ type: 'Other Expense' }, today)).toMatchObject({ description: 'Other Expense' });
    expect(resolveDraftExpenseFields({ type: 'Other Expense', otherType: 'Courier' }, today)).toMatchObject({ description: 'Courier' });
  });

  it('rejects malformed values even in a draft', () => {
    expect(resolveDraftExpenseFields({ type: 'Visa Expense', date: '04/12/2026' }, today)).toEqual({ error: 'Date is not a valid date' });
    expect(resolveDraftExpenseFields({ type: 'Hotel', checkOutDate: 'soon' }, today)).toEqual({ error: 'Check-out date is not a valid date' });
    expect(resolveDraftExpenseFields({ type: 'Visa Expense', location: 42 }, today)).toEqual({ error: 'Invalid text value' });
    expect('error' in resolveDraftExpenseFields({ type: 'Visa Expense', location: 'x'.repeat(256) }, today)).toBe(true);
  });
});

describe('parseMarketingRequestFields', () => {
  it('a submission still needs a title and a description', () => {
    expect(parseMarketingRequestFields({ title: 'Brochure' }, { draft: false })).toEqual({ ok: false, error: 'Title and description are required' });
  });

  it('a draft needs only a title or a description', () => {
    expect(parseMarketingRequestFields({}, { draft: true }).ok).toBe(false);
    const parsed = parseMarketingRequestFields({ title: ' Brochure ' }, { draft: true });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.fields.title).toBe('Brochure');
      // A draft keeps an unpicked product blank; a submission falls back to Other.
      expect(parsed.fields.productCategory).toBe('');
      expect(parsed.fields.priority).toBe('medium');
    }
    const submitted = parseMarketingRequestFields({ title: 'Brochure', description: 'A4' }, { draft: false });
    expect(submitted.ok && submitted.fields.productCategory).toBe('Other');
  });

  it('validates what is supplied, draft or not', () => {
    expect(parseMarketingRequestFields({ title: 'x', neededByDate: 'next week' }, { draft: true }))
      .toEqual({ ok: false, error: 'Needed-by date is not a valid date' });
    expect(parseMarketingRequestFields({ title: 'x'.repeat(256) }, { draft: true }).ok).toBe(false);
    const parsed = parseMarketingRequestFields({ title: 'x', priority: 'ASAP', attachments: ['a.pdf', 3, ' '] }, { draft: true });
    expect(parsed.ok && parsed.fields.priority).toBe('medium');
    expect(parsed.ok && parsed.fields.attachments).toEqual(['a.pdf']);
  });
});

describe('marketing drafts are never reminded or escalated', () => {
  const longAgo = '2020-01-01';

  it('a draft past its needed-by date is neither overdue nor due', () => {
    const draft = { status: DRAFT_STATUS as 'draft', needed_by_date: longAgo, timeline: null };
    expect(isMarketingRequestOverdue(draft)).toBe(false);
    expect(marketingReminderBand(draft)).toBe('none');
  });

  it('the same request once submitted is overdue', () => {
    const submitted = { status: 'submitted' as const, needed_by_date: longAgo, timeline: null };
    expect(isMarketingRequestOverdue(submitted)).toBe(true);
    expect(marketingReminderBand(submitted)).toBe('overdue');
  });
});
