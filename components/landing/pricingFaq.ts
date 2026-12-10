import { TRIAL_DAYS } from '@/lib/plans';

// Shared by the visible FAQ on /pricing and its FAQPage JSON-LD (app/pricing/page.tsx),
// so structured data always matches what is on the page.
export const PRICING_FAQ: { q: string; a: string }[] = [
  {
    q: 'How do we pay?',
    a: 'There is no online checkout. After you choose a plan we send a GST invoice; you pay by bank transfer, UPI or cheque and share the payment reference. Our team confirms the payment and activates your organization — usually within one business day.',
  },
  {
    q: 'Is there a trial?',
    a: `Yes — every new organization gets a ${TRIAL_DAYS}-day guided trial with the modules of the plan it requested, so your team can use real data before the first invoice.`,
  },
  {
    q: 'What counts as a user?',
    a: 'Any active login in your organization. Deactivated employees and exited staff do not count. Partner-portal accounts are included in your user count.',
  },
  {
    q: 'What happens if we go over our user limit?',
    a: 'You can keep adding users at the per-user rate for your plan; it is added to your next invoice. Or move up a plan whenever it becomes cheaper.',
  },
  {
    q: 'What happens if an invoice is not paid?',
    a: 'After the due date there is a 7-day grace period with reminders. After that the workspace becomes read-only until payment is confirmed — your data is never deleted for non-payment.',
  },
  {
    q: 'Can we change plans later?',
    a: 'Yes. Upgrades apply immediately and are billed pro-rata; downgrades take effect at the next billing period.',
  },
];
