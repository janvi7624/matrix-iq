import { TRIAL_DAYS } from '@/lib/plans';

// Shared by the visible FAQ on /pricing and its FAQPage JSON-LD (app/pricing/page.tsx),
// so structured data always matches what is on the page. No prices or
// percentages here: those are set in Platform → Pricing and shown live.
export const PRICING_FAQ: { q: string; a: string }[] = [
  {
    q: 'How do we pay?',
    a: 'There is no online checkout. After you send your selection we confirm it with you and send a GST invoice; you pay by bank transfer, UPI or cheque and share the payment reference. Our team confirms the payment and activates your organization — usually within one business day.',
  },
  {
    q: 'Is there a trial?',
    a: `Yes — every new organization gets a ${TRIAL_DAYS}-day guided trial with the modules it selected, so your team can use real data before the first invoice.`,
  },
  {
    q: 'How is the price worked out?',
    a: 'It is the price of each module you select, plus your number of users times the price per user, plus your storage in GB times the price per GB. Administration modules follow their own rule, shown in the calculator. A one-time installation charge is added to your first invoice. GST is added at the end.',
  },
  {
    q: 'Is there an installation charge?',
    a: 'Yes, one time, on your first invoice. The amount depends on where your data is kept: on the MatrixIQ cloud, or in your own database and storage (on-premise). The calculator shows both. Adding users or changing modules later does not charge it again.',
  },
  {
    q: 'Can we use our own database and storage?',
    a: 'Yes. Choose “Your own database and storage (on-premise)” in the calculator. It has its own installation charge and no monthly storage charge. An annual maintenance charge (AMC) applies as shown there.',
  },
  {
    q: 'When are the Administration modules free?',
    a: 'When your monthly amount for modules, users and storage reaches the limit shown in the calculator, every Administration module is free. Below it, one monthly fee covers the Administration modules you select. The rule is the same for monthly and yearly billing.',
  },
  {
    q: 'Why are some modules always included?',
    a: 'Every organization needs them to work — for example user and role management. They are ticked for you and cost nothing extra.',
  },
  {
    q: 'What counts as a user?',
    a: 'Any active login in your organization. Deactivated employees and exited staff do not count. Partner-portal accounts are included in your user count.',
  },
  {
    q: 'What happens if we add more users later?',
    a: 'You can keep adding users at the price per user in your subscription; they are added to your next invoice.',
  },
  {
    q: 'Is there a discount for paying yearly?',
    a: 'Yes. A yearly subscription is 12 months less the yearly discount shown in the calculator, invoiced once a year. GST is added after the discount.',
  },
  {
    q: 'What happens if an invoice is not paid?',
    a: 'After the due date there is a 7-day grace period with daily reminders. After that the service is paused until payment is confirmed — your data is never deleted for non-payment.',
  },
  {
    q: 'Can we change our modules later?',
    a: 'Yes. Your administrator can send a new selection from inside MatrixIQ at any time. We confirm it with you before anything changes, and your data stays when a module is turned off.',
  },
];
