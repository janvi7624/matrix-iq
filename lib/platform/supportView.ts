import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';

// Support access — a READ-ONLY look inside one organization for the platform
// support team: its people, its recent activity and its support tickets.
// Nothing here can change the organization's data. Every opening is audited
// by the page. (A full "view as user" session comes later.) Server only.

async function select<T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

export interface SupportUserRow { id: string; name: string; username: string; email: string; role: string; department: string; status: string; last_login_at: string | null }
export interface SupportActivityRow { id: string; at: string; by: string; action: string; entity_type: string; remarks: string }
export interface SupportTicketRow { id: string; ticket_number: string; title: string; priority: string; status: string; created_at: string }

export async function supportSnapshot(orgId: string) {
  const [users, activity, tickets] = await Promise.all([
    select<SupportUserRow>(
      `SELECT u.id, u.name, u.username, u.email, COALESCE(r.label, r.key, '') AS role, COALESCE(u.department, '') AS department, u.status, u."lastLoginAt" AS last_login_at
         FROM users u LEFT JOIN roles r ON r.id = u."roleId"
        WHERE u.organization_id = :orgId AND u."deletedAt" IS NULL
        ORDER BY u."lastLoginAt" DESC NULLS LAST LIMIT 300`,
      { orgId }
    ),
    select<SupportActivityRow>(
      `SELECT id, at, by, action, COALESCE(entity_type, '') AS entity_type, COALESCE(remarks, '') AS remarks
         FROM audit_logs WHERE organization_id = :orgId ORDER BY at DESC LIMIT 100`,
      { orgId }
    ),
    select<SupportTicketRow>(
      `SELECT id, ticket_number, title, priority, status, created_at
         FROM support_tickets WHERE organization_id = :orgId AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50`,
      { orgId }
    ).catch(() => [] as SupportTicketRow[])
  ]);
  return { users, activity, tickets };
}
