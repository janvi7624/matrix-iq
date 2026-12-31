import type { Model, ModelStatic } from 'sequelize';
import { NotificationRecord } from './types';
import { db, isUuid } from './db';
import { findAppreciation } from './appreciationStore';

// Every entity_type ever passed to notifyUsers() (lib/notificationStore.ts),
// paired with (a) the route a notification of that type should open and (b)
// how to confirm the referenced record still exists. Notification.entityId
// is a polymorphic UUID with no FK/association (see db/models/notification.js),
// so a stale reference — the record was deleted after the notification was
// created — has to be checked explicitly rather than relying on a join.
//
// Add an entry here whenever a new notifyUsers() call site introduces a new
// entity_type; anything not listed below has no known destination and is
// treated as non-actionable.
type EntityResolver =
  | {
      href: (entityId: string) => string;
      exists: (entityId: string) => Promise<boolean>;
    }
  | {
      /** For links that depend on the record itself (its date) or on who the notification went to (its type). Null = record gone. */
      open: (entityId: string, type: string) => Promise<string | null>;
    };

const MODEL_NAMES = ['DemoSchedule', 'MarketingRequest', 'Project', 'ReimbursementSheet', 'TmsProject', 'TmsBomRequest', 'TmsProcurement', 'TmsTask', 'TravelSchedule', 'Lead', 'Quotation', 'GeneralTask', 'LeaveRequest', 'Reimbursement', 'OfficeOperationExpense', 'DailyReport', 'DailyReportLeaveClaim', 'DailyReportEditRequest', 'DailyReportWarning', 'DailyReportNotificationEvent', 'DailyReportEscalation', 'SupportTicket', 'PartnerQuotationRequest', 'FestivalCampaign', 'Partner'] as const;

async function existsIn(modelName: (typeof MODEL_NAMES)[number], entityId: string): Promise<boolean> {
  if (!isUuid(entityId)) return false;
  const model = db[modelName] as unknown as ModelStatic<Model>;
  const row = await model.findByPk(entityId, { attributes: ['id'] });
  return !!row;
}

async function readFrom(modelName: (typeof MODEL_NAMES)[number], entityId: string, attributes: string[]): Promise<Record<string, string> | null> {
  if (!isUuid(entityId)) return null;
  const model = db[modelName] as unknown as ModelStatic<Model>;
  const row = await model.findByPk(entityId, { attributes });
  return row ? (row.get({ plain: true }) as Record<string, string>) : null;
}

/**
 * The employee's own report for the day the notification is about — the same
 * address the email's button uses. Without the date the page opens on today,
 * so "yesterday's report is missing" showed an empty form for today.
 */
async function ownReportDay(modelName: (typeof MODEL_NAMES)[number], entityId: string): Promise<string | null> {
  const row = await readFrom(modelName, entityId, ['report_date']);
  return row && `/daily-reports?date=${row.report_date}`;
}

// employee_appreciations has no Sequelize model (raw SQL — lib/appreciationStore.ts).
async function appreciationExists(entityId: string): Promise<boolean> {
  if (!isUuid(entityId)) return false;
  try {
    return !!(await findAppreciation(entityId));
  } catch {
    return false;
  }
}

// Some entity types have no per-record detail route (see the modules
// listed in each case) — their notification still opens a real, useful
// page (the record's own list view), so it's a valid destination per "a
// valid route" in the actionability rule, just not a deep link.
const RESOLVERS: Record<string, EntityResolver> = {
  demo: { href: (id) => `/demo-schedule?open=${id}`, exists: (id) => existsIn('DemoSchedule', id) },
  // "Fill the demo report" — opens Demo Schedule with the report pop-up up (lib/demoReportReminder.ts).
  demo_report: { href: (id) => `/demo-schedule?report=${id}`, exists: (id) => existsIn('DemoSchedule', id) },
  marketing_request: { href: (id) => `/marketing-requests/${id}`, exists: (id) => existsIn('MarketingRequest', id) },
  // Client festival greeting campaign awaiting approval / sent / skipped (lib/festivalCampaignStore.ts).
  festival_campaign: { href: () => '/festival-campaigns', exists: (id) => existsIn('FestivalCampaign', id) },
  // Employee Appreciation (app/api/hr/appreciations). Submitted / decided
  // notices go to the HR Manager and the nominating manager → the review page;
  // the appreciated employee cannot open that page, so theirs uses its own
  // type and opens their profile, where approved appreciations are listed.
  employee_appreciation: { href: () => '/hr/appreciation', exists: appreciationExists },
  // Trial or subscription ended (lib/platform/serviceEndSweep.ts): the dashboard shows the notice.
  service_ending: { href: () => '/', exists: async () => true },
  vendor_assessment: { href: (id) => `/vendor-assessment?open=${id}`, exists: async () => true },
  // HR → Hiring: new analysed application / interview assigned (lib/hiring/notify.ts).
  // Opening it re-checks the viewer's Hiring access, so a stale link shows "not found", not data.
  hiring_application: { href: (id) => `/hr/hiring/candidates/${id}`, exists: async (id) => isUuid(id) },
  // Someone withdrew a consent, or it expired (lib/obedien/events.ts): the list to find that person in.
  consent: { open: async (id, type) => (isUuid(id) ? (type === 'consent_recruitment_stopped' ? '/hr/hiring/candidates' : '/leads') : null) },
  employee_appreciation_received: { href: () => '/profile', exists: appreciationExists },
  project: { href: (id) => `/projects/${id}`, exists: (id) => existsIn('Project', id) },
  follow_up_sheet: { href: () => '/follow-ups', exists: async () => true },
  reimbursement_sheet: { href: () => '/reimbursement', exists: (id) => existsIn('ReimbursementSheet', id) },
  // "Please upload your bills again" (lib/missingBills.ts) — entity_id is one of
  // the affected claims; it opens the Reimbursement page, where the panel lists them all.
  reimbursement_bill: { href: () => '/reimbursement', exists: (id) => existsIn('Reimbursement', id) },
  tms_project: { href: (id) => `/tms/projects/${id}`, exists: (id) => existsIn('TmsProject', id) },
  tms_bom_request: { href: (id) => `/tms/bom-requests/${id}`, exists: (id) => existsIn('TmsBomRequest', id) },
  tms_procurement: { href: (id) => `/tms/procurement/${id}`, exists: (id) => existsIn('TmsProcurement', id) },
  tms_task: { href: (id) => `/tms/tasks/${id}`, exists: (id) => existsIn('TmsTask', id) },
  travel_schedule: { href: (id) => `/travel-schedule/${id}`, exists: (id) => existsIn('TravelSchedule', id) },
  lead: { href: () => '/leads', exists: (id) => existsIn('Lead', id) },
  // The 9 AM "leads to call today" message (lib/ai/dailyBrief.ts) opens the
  // dashboard, where the call list is; its id is one of those leads.
  dashboard: { href: () => '/', exists: async () => true },
  // AI Client Acquisition (lib/acquisition/autonomous.ts): pitches waiting for
  // approval open the queue; a reply opens its prospect. No Sequelize model
  // (raw SQL), and the prospect page says so itself when it was deleted.
  acquisition: { href: () => '/acquisition', exists: async () => true },
  acquisition_prospect: { href: (id) => `/acquisition/${id}`, exists: async () => true },
  // Internal staff side of partner onboarding (approvers, creator/RM). The
  // partner's own notifications keep entityType 'partner', which their portal handles.
  partner_approval: { href: (id) => `/partners/${id}`, exists: (id) => existsIn('Partner', id) },
  // A batch of leads handed to a rep to call — opens their call queue rather
  // than one of the leads (lib/leadCall.ts, app/api/leads/assign).
  lead_assignment: { href: () => '/leads?filter=to-call', exists: (id) => existsIn('Lead', id) },
  // A card a colleague scanned and handed over (lib/leadHandover.ts) — opens
  // straight onto the recipient's "Assigned To Me" list, where it now sits.
  lead_handover: { href: () => '/leads?filter=assigned-to-me', exists: (id) => existsIn('Lead', id) },
  // Reuses the highlight-and-auto-expand row on My Quotations rather than a
  // dedicated per-quotation page (none exists) — see components/
  // MyQuotationsView.tsx / QuotationTable.tsx.
  quotation: { href: (id) => `/my-quotations?highlight=${id}`, exists: (id) => existsIn('Quotation', id) },
  // One universal detail page for a GeneralTask regardless of source_module
  // (admin- or hr-assigned) — authorization inside the page decides what the
  // viewer (assignee, reviewer, creator, or manager) may see/do.
  general_task: { href: (id) => `/my-tasks/${id}`, exists: (id) => existsIn('GeneralTask', id) },
  // Partner Portal. A partner-submitted project is an ordinary Project row,
  // so the INTERNAL destination is the normal project page — it is the
  // PARTNER-side href that differs, which is why these also appear in
  // PARTNER_RESOLVERS below.
  partner_project: { href: (id) => `/projects/${id}`, exists: (id) => existsIn('Project', id) },
  partner_quotation: { href: (id) => `/my-quotations?highlight=${id}`, exists: (id) => existsIn('Quotation', id) },
  support_ticket: { href: (id) => `/support/${id}`, exists: (id) => existsIn('SupportTicket', id) },
  // The sales-side queue. Highlighted by id so the row opens directly rather
  // than leaving someone to find it in a list.
  partner_quotation_request: {
    href: (id) => `/quotation-requests?highlight=${id}`,
    exists: (id) => existsIn('PartnerQuotationRequest', id)
  },
  partner_support_ticket: { href: (id) => `/support/${id}`, exists: (id) => existsIn('SupportTicket', id) },
  // Daily Report Management. Three entity types, because the three
  // notifications want three different destinations: a submitted report
  // opens the Team tab of the merged Daily Report page, a leave claim opens
  // HR's review queue, and a warning or reminder opens the employee's own
  // tab. Team Daily Reports is a tab rather than its own page now (see
  // ABSORBED_INTO_MERGED_PAGE), hence ?tab=team; the old /daily-reports/team
  // route still redirects here, so notifications sent before the merge
  // continue to resolve.
  //
  // Reminders and warnings deliberately carry the id of the row that proves
  // the event happened — a notification ledger row or a warning row — rather
  // than a report id, because at the moment either is sent there IS no
  // report; that is what they are about. Both still resolve to a real page
  // with the reporting date pre-selected.
  // Daily report links match the email sent with each notification
  // (actionPath in lib/dailyReportNotify.ts and lib/dailyReportScheduler.ts).
  // "submitted" goes to the manager; every other type goes to the employee.
  daily_report: {
    open: async (id, type) => {
      if (type !== 'daily_report_submitted') return ownReportDay('DailyReport', id);
      const row = await readFrom('DailyReport', id, ['report_date']);
      return row && `/daily-reports?tab=team&date=${row.report_date}&report=${id}`;
    }
  },
  daily_report_leave_claim: {
    // The claim goes to HR; the decision (or "marked on leave") to the employee, who cannot open HR's page.
    open: async (id, type) => {
      if (type !== 'daily_report_leave_claim') return ownReportDay('DailyReportLeaveClaim', id);
      return (await existsIn('DailyReportLeaveClaim', id)) ? `/hr/daily-reports?tab=leave&claim=${id}` : null;
    }
  },
  // Without an entry here the bell notification silently resolves to nothing
  // and is filtered out as non-actionable — the exact bug recorded a few lines
  // below. The manager's landing place is the team tab for that day.
  daily_report_edit_request: {
    open: async (id, type) => {
      if (type !== 'daily_report_edit_request') return ownReportDay('DailyReportEditRequest', id);
      const row = await readFrom('DailyReportEditRequest', id, ['report_date']);
      return row && `/daily-reports?tab=team&date=${row.report_date}&editRequest=${id}`;
    }
  },
  daily_report_warning: { open: (id) => ownReportDay('DailyReportWarning', id) },
  // The reminder notifications reference a daily_report_notification_events
  // row — see the comment above. Kept as its own entity type so a reminder
  // can be told apart from a warning in the bell's own history.
  daily_report_reminder: {
    open: (id) => ownReportDay('DailyReportNotificationEvent', id)
  },
  // The HR escalation notice. entity_id is the monthly escalation record —
  // the row whose uniqueness is what caps this at one per employee per month
  // — so the bell entry survives and resolves even after the warnings it was
  // raised over have been individually waived.
  daily_report_escalation: {
    open: async (id, type) => {
      const row = await readFrom('DailyReportEscalation', id, ['employee_id', 'month_key']);
      if (!row) return null;
      const employee = type === 'daily_report_escalation_action_pending' ? '' : `&employee=${row.employee_id}`;
      return `/hr/daily-reports?tab=warnings${employee}&month=${row.month_key}`;
    }
  },
  // Both previously had NO resolver entry at all — every "ready for
  // Accounts" notification for these two sources silently resolved to
  // nothing and was filtered out as non-actionable (see
  // resolveActionableNotifications below). Now they open the unified
  // Accounts Payment Queue instead of a per-record page, since that's the
  // real destination for "go pay this" from here on.
  //
  // admin_expense's entity_id is a batch id (Reimbursement.admin_note, a
  // free-text string like "admin-<timestamp>"), not a row's UUID primary
  // key — existsIn's findByPk lookup doesn't apply, so this checks for any
  // row in that batch directly instead.
  admin_expense: {
    href: (id) => `/accounts/payments?highlight=admin_expense:${id}`,
    exists: async (id) => {
      const count = await db.Reimbursement.count({ where: { admin_note: id, is_admin_entry: true } as never });
      return count > 0;
    }
  },
  // A new entry's "ready for Accounts" notice — goes to Accounts staff.
  office_operation_expense: {
    href: () => '/accounts/payments',
    exists: (id) => existsIn('OfficeOperationExpense', id)
  },
  // Hold/resume on an Office Operation Expense monthly SHEET — goes the
  // other way, to the HR/Admin staff who logged its entries, so it opens
  // their own module (they can't reach the Accounts queue). entityId is one
  // of the sheet's entries: notifications.entityId is a UUID column, so the
  // sheet's month key ('2026-09') itself can't be stored there.
  office_expense_sheet: {
    href: () => '/office-operation-expenses',
    exists: (id) => existsIn('OfficeOperationExpense', id)
  }
};

// Resolves each notification's real destination and drops any that don't
// have one — an entity_type this module doesn't recognize, a missing
// entity_id, or a reference to a record that's since been deleted. Runs the
// existence checks in parallel rather than per-row awaits in a loop.
/**
 * Destinations for a PARTNER session.
 *
 * A separate map rather than a branch inside each entry, and deliberately an
 * ALLOW-LIST: an entity type absent from here resolves to nothing for a
 * partner and is dropped as non-actionable. That is the safe direction. The
 * internal map above sends almost everything to /projects, /my-quotations,
 * /support and similar — every one of which proxy.ts refuses a partner — so
 * falling back to it would hand partners a bell full of links that bounce
 * them to the portal home with no explanation.
 *
 * It also means an internal-only notification that somehow reached a partner
 * (a mis-targeted notifyUsers call) is silently hidden rather than
 * advertising the existence of an internal record.
 */
const PARTNER_RESOLVERS: Record<string, EntityResolver> = {
  partner_project: { href: (id) => `/partner/projects/${id}`, exists: (id) => existsIn('Project', id) },
  // A partner-submitted project also notifies on the plain 'project' type
  // (the assignment notice), so both map to the portal page.
  project: { href: (id) => `/partner/projects/${id}`, exists: (id) => existsIn('Project', id) },
  partner_quotation: { href: () => '/partner/quotations', exists: (id) => existsIn('Quotation', id) },
  demo: { href: () => '/partner/demos', exists: (id) => existsIn('DemoSchedule', id) },
  partner_support_ticket: { href: () => '/partner/support', exists: (id) => existsIn('SupportTicket', id) },
  partner_quotation_request: {
    href: () => '/partner/quotations',
    exists: (id) => existsIn('PartnerQuotationRequest', id)
  },
  // A partner-raised marketing request notifies on the same 'marketing_request'
  // type the internal flow already uses (final submission, rejection). Only
  // the href differs — /marketing-requests is refused to partners by Layer 1.
  marketing_request: { href: () => '/partner/marketing-requests', exists: (id) => existsIn('MarketingRequest', id) },
  support_ticket: { href: () => '/partner/support', exists: (id) => existsIn('SupportTicket', id) }
};

export interface ResolveOptions {
  /**
   * Resolve for an external partner session. Partner and internal sessions
   * get entirely different destinations for the same notification, because
   * the same record lives at two different URLs and each audience may only
   * reach one of them.
   */
  isPartner?: boolean;
}

export async function resolveActionableNotifications(
  notifications: Omit<NotificationRecord, 'href'>[],
  options: ResolveOptions = {}
): Promise<NotificationRecord[]> {
  const map = options.isPartner ? PARTNER_RESOLVERS : RESOLVERS;
  const withHref = await Promise.all(
    notifications.map(async (n) => {
      const resolver = map[n.entity_type];
      if (!resolver || !n.entity_id) return null;
      if ('open' in resolver) {
        const href = await resolver.open(n.entity_id, n.type);
        return href ? { ...n, href } : null;
      }
      const ok = await resolver.exists(n.entity_id);
      if (!ok) return null;
      return { ...n, href: resolver.href(n.entity_id) };
    })
  );
  return withHref.filter((n): n is NotificationRecord => n !== null);
}
