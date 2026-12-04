// Who a newly SUBMITTED marketing request goes to, and telling them.
//
// Moved out of app/api/marketing-requests/route.ts (a route file may only
// export HTTP handlers) because submitting a saved draft —
// app/api/marketing-requests/[id]/draft/route.ts — has to route and announce
// the request exactly as a fresh submission does. A draft itself is never
// routed: nobody is assigned until it is submitted.

import { getAppConfig } from './appConfigStore';
import { listMarketingRoster } from './marketingRoster';
import { resolveCategoryDepartmentManager } from './marketingTechAutoAssign';
import { notifyUsers } from './notificationStore';
import { sendMarketingRequestLifecycleEmail } from './email/notifications';
import { findUserByUsername } from './userStore';
import { MarketingRequestRecord } from './types';

export interface NewRequestRouting {
  marketingTeam: { username: string }[];
  ownerUsername: string;
  ownerId: string;
  autoTech: { id: string; username: string; name: string } | null;
}

export async function resolveNewRequestRouting(productCategory: string): Promise<NewRequestRouting> {
  // New tickets default-route to the configured Marketing Owner
  const appConfig = await getAppConfig();
  // With more than one Marketing member, a configured single owner would
  // funnel every request to one person. Broadcast to the whole team instead
  // and let whoever is free claim it; the owner only applies to a one-person team.
  const marketingTeam = await listMarketingRoster();
  const ownerUsername = marketingTeam.length > 1 ? '' : appConfig.marketingOwnerUsername || '';
  const ownerId = ownerUsername ? appConfig.marketingOwnerId || '' : '';
  // Technical verifier defaults to the category's department manager.
  const autoTech = await resolveCategoryDepartmentManager(productCategory);
  return { marketingTeam, ownerUsername, ownerId, autoTech };
}

export async function notifyMarketingOfNewRequest(
  created: MarketingRequestRecord,
  submittedBy: string,
  marketingTeam: { username: string }[]
): Promise<void> {
  const { title, product_category: productCategory } = created;
  if (created.assigned_to && created.assigned_to !== submittedBy) {
    // An explicit Marketing Owner is still honoured when configured —
    // single-owner notification, same as before.
    await notifyUsers([created.assigned_to], {
      title: 'New marketing request',
      body: `${submittedBy} submitted "${title}" (${productCategory})`,
      type: 'marketing_request_created',
      entityType: 'marketing_request',
      entityId: created.id
    });
    const owner = await findUserByUsername(created.assigned_to);
    if (owner?.email) {
      void sendMarketingRequestLifecycleEmail({
        name: owner.name,
        email: owner.email,
        event: 'created',
        title,
        detail: `Submitted by ${submittedBy} (${productCategory})`
      });
    }
    return;
  }

  // No single owner configured — every new request goes out to the
  // WHOLE Marketing team at once (e.g. both Divya and Shivam), so
  // whoever's free picks it up first instead of waiting for a manual
  // assignment. They can hand it to each other afterward (see
  // /api/marketing-requests/[id]/exchange).
  const targets = marketingTeam.filter((m) => m.username.toLowerCase() !== submittedBy.toLowerCase());
  if (!targets.length) return;
  await notifyUsers(targets.map((m) => m.username), {
    title: 'New marketing request',
    body: `${submittedBy} submitted "${title}" (${productCategory}) — first to claim it owns it.`,
    type: 'marketing_request_created',
    entityType: 'marketing_request',
    entityId: created.id
  });
  for (const member of targets) {
    const fullUser = await findUserByUsername(member.username);
    if (fullUser?.email) {
      void sendMarketingRequestLifecycleEmail({
        name: fullUser.name,
        email: fullUser.email,
        event: 'created',
        title,
        detail: `Submitted by ${submittedBy} (${productCategory})`
      });
    }
  }
}
