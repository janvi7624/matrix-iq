import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { clientDirectoryKey } from '../clientSimilarity';
import { buildClientContexts, type ClientContext, type ClientProjectRow } from './clientContext';

export * from './clientContext';

// Database half of the Client Master source — see ./clientContext.ts for the
// rules. Every statement filters organization_id explicitly.

// ---------------------------------------------------------------------------
// Database (explicit organization_id on every table)
// ---------------------------------------------------------------------------

export async function clientProjectRows(org: string): Promise<ClientProjectRow[]> {
  return (await sequelize.query(
    `SELECT p.id, p.company, COALESCE(p.city, '') AS city, COALESCE(p.state, '') AS state, COALESCE(p.status::text, 'active') AS status,
            p.created_at, p.updated_at, COALESCE(NULLIF(u.name, ''), u.username) AS owner_name,
            COALESCE(array_agg(DISTINCT COALESCE(NULLIF(qp.domain_key::text, ''), NULLIF(q.domain_summary, '')))
                       FILTER (WHERE COALESCE(NULLIF(qp.domain_key::text, ''), NULLIF(q.domain_summary, '')) IS NOT NULL), '{}') AS domains
       FROM projects p
       LEFT JOIN users u ON u.id = p.created_by AND u.organization_id = p.organization_id
       LEFT JOIN quotations q ON q.project_id = p.id AND q.organization_id = p.organization_id AND q.deleted_at IS NULL
       LEFT JOIN quotation_products qp ON qp.quotation_id = q.id AND qp.organization_id = p.organization_id
      WHERE p.organization_id = :org AND p.deleted_at IS NULL AND btrim(COALESCE(p.company, '')) <> ''
      GROUP BY p.id, u.name, u.username`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as ClientProjectRow[];
}

export async function clientContexts(org: string): Promise<ClientContext[]> {
  return buildClientContexts(await clientProjectRows(org));
}

export async function clientContextFor(org: string, clientKey: string): Promise<ClientContext | null> {
  return (await clientContexts(org)).find((c) => c.clientKey === clientKey) ?? null;
}

export interface ClientContactOption {
  name: string;
  mobile: string;
  email: string;
}

/** Contacts recorded on this client's projects — for pre-filling the CRM hand-off only. Never stored by acquisition. */
export async function clientContacts(org: string, clientKey: string): Promise<ClientContactOption[]> {
  const rows = (await sequelize.query(
    `SELECT company, COALESCE(client_name, '') AS client_name, COALESCE(contact_person, '') AS contact_person,
            COALESCE(phone, '') AS phone, COALESCE(email, '') AS email, COALESCE(alt_contact_phone, '') AS alt_contact_phone
       FROM projects
      WHERE organization_id = :org AND deleted_at IS NULL AND btrim(COALESCE(company, '')) <> ''
      ORDER BY updated_at DESC`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as { company: string; client_name: string; contact_person: string; phone: string; email: string; alt_contact_phone: string }[];
  const out: ClientContactOption[] = [];
  const seen = new Set<string>();
  const push = (name: string, mobile: string, email: string) => {
    const n = name.trim(), m = mobile.trim(), e = email.trim();
    if (!n || (!m && !e)) return;
    const k = `${n}|${m}|${e}`.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ name: n, mobile: m, email: e });
  };
  for (const r of rows) {
    if (clientDirectoryKey(r.company) !== clientKey) continue;
    push(r.client_name, r.phone, r.email);
    push(r.contact_person, r.alt_contact_phone, '');
  }
  return out.slice(0, 20);
}
