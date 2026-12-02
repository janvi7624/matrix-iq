import { MarketingRequestRecord } from '@/lib/types';
import { notifyUsers } from '@/lib/notificationStore';
import { sendMarketingRequestLifecycleEmail } from '@/lib/email/notifications';
import { findUserByUsername } from '@/lib/userStore';

/**
 * Completing a request delivers what Marketing already submitted — their
 * prepared content and files — so nobody has to upload or submit it again.
 * Used when Technical approves, and when a non-technical request leaves
 * Marketing (no technical check to wait for).
 */
export function completionPatch(existing: MarketingRequestRecord, notes = ''): Partial<MarketingRequestRecord> {
  const files = existing.marketing_attachments?.length ? existing.marketing_attachments : existing.final_submission_files || [];
  const message = notes || existing.marketing_remarks || '';
  return {
    status: 'completed',
    final_submission_notes: message,
    final_submission_files: files,
    completion_notes: message || existing.completion_notes,
    delivered_files: files.length ? files : existing.delivered_files,
    updated_at: new Date().toISOString()
  };
}

/** Tells the requester their request is done (in-app + email). */
export async function notifyRequesterCompleted(existing: MarketingRequestRecord, by: string): Promise<void> {
  if (!existing.created_by || existing.created_by === by) return;
  await notifyUsers([existing.created_by], {
    title: 'Marketing request completed!',
    body: `Your request "${existing.title}" is ready — open it to see the final content and files.`,
    type: 'marketing_request_completed',
    entityType: 'marketing_request',
    entityId: existing.id
  });
  const requester = await findUserByUsername(existing.created_by);
  if (requester?.email) {
    void sendMarketingRequestLifecycleEmail({
      name: requester.name,
      email: requester.email,
      event: 'completed',
      title: existing.title,
      detail: `Completed by ${by}`
    });
  }
}
