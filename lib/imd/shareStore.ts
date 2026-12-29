import { createHash, randomBytes } from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { ImdError } from './catalogStore';
import { LEVEL_LABEL, LEVELS } from './levels';
import type { Boq } from './pricing';

// Client share links for a frozen design version. Only the SHA-256 of the
// token is stored; the raw token exists once, in the URL we hand back.
// Public reads run under runAsOrg(host organization) so sqlOrgId still scopes.

export interface ShareLink {
  id: string;
  version_id: string;
  version_no: number;
  allow_response: boolean;
  expires_at: string;
  revoked_at: string | null;
  view_count: number;
  last_viewed_at: string | null;
  response: 'approved' | 'changes_requested' | null;
  response_note: string;
  responder_name: string;
  responded_at: string | null;
  created_at: string;
}

export interface PublicShareView {
  link_id: string;
  design_id: string;
  design_name: string;
  project_id: string;
  client_name: string;
  company: string;
  version_no: number;
  version_label: string;
  boq: Boq;
  allow_response: boolean;
  expires_at: string;
  response: ShareLink['response'];
  response_note: string;
  responder_name: string;
  responded_at: string | null;
  design_created_by: string | null;
}

async function select<T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> {
  return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as T[];
}
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export async function listShareLinks(designId: string): Promise<ShareLink[]> {
  const org = await sqlOrgId('imd share list');
  const rows = await select<Record<string, unknown>>(
    `SELECT s.*, v.version_no FROM imd_share_links s JOIN imd_design_versions v ON v.id = s.version_id
      WHERE s.organization_id = :org AND s.design_id = :designId ORDER BY s.created_at DESC`,
    { org, designId }
  );
  return rows.map((r) => ({
    id: r.id as string,
    version_id: r.version_id as string,
    version_no: Number(r.version_no),
    allow_response: Boolean(r.allow_response),
    expires_at: iso(r.expires_at) || '',
    revoked_at: iso(r.revoked_at),
    view_count: Number(r.view_count) || 0,
    last_viewed_at: iso(r.last_viewed_at),
    response: (r.response as ShareLink['response']) || null,
    response_note: (r.response_note as string) || '',
    responder_name: (r.responder_name as string) || '',
    responded_at: iso(r.responded_at),
    created_at: iso(r.created_at) || ''
  }));
}

/** Creates a link and returns the raw token (shown once). */
export async function createShareLink(input: { designId: string; versionId: string; days: number; allowResponse: boolean; userId: string }): Promise<string> {
  const org = await sqlOrgId('imd share create');
  const [v] = await select<{ id: string }>(`SELECT id FROM imd_design_versions WHERE organization_id = :org AND id = :vid AND design_id = :did`, { org, vid: input.versionId, did: input.designId });
  if (!v) throw new ImdError('Save a version before sharing.');
  const days = Math.max(1, Math.min(90, Math.round(input.days) || 14));
  const token = randomBytes(32).toString('base64url');
  await select(
    `INSERT INTO imd_share_links (organization_id, design_id, version_id, token_hash, allow_response, expires_at, created_by)
     VALUES (:org, :did, :vid, :hash, :allow, now() + (:days || ' days')::interval, :userId) RETURNING id`,
    { org, did: input.designId, vid: input.versionId, hash: hashToken(token), allow: input.allowResponse, days: String(days), userId: input.userId }
  );
  await select(`UPDATE imd_designs SET status = 'shared', updated_at = now() WHERE organization_id = :org AND id = :did AND status IN ('draft','ready','changes_requested') RETURNING id`, { org, did: input.designId });
  return token;
}

export async function revokeShareLink(designId: string, linkId: string): Promise<boolean> {
  const org = await sqlOrgId('imd share revoke');
  if (!/^[0-9a-f-]{36}$/i.test(linkId)) return false;
  return (await select(`UPDATE imd_share_links SET revoked_at = now() WHERE organization_id = :org AND design_id = :designId AND id = :linkId AND revoked_at IS NULL RETURNING id`, { org, designId, linkId })).length > 0;
}

/** Live link by token, or null if unknown / revoked / expired. Counts the view when asked. */
export async function openShareLink(token: string, countView: boolean): Promise<PublicShareView | null> {
  if (!TOKEN_RE.test(token)) return null;
  const org = await sqlOrgId('imd share open');
  const [r] = await select<Record<string, unknown>>(
    `SELECT s.id AS link_id, s.allow_response, s.expires_at, s.response, s.response_note, s.responder_name, s.responded_at,
            d.id AS design_id, d.name AS design_name, d.project_id, d.created_by AS design_created_by,
            p.client_name, p.company, v.version_no, v.label AS version_label, v.boq
       FROM imd_share_links s
       JOIN imd_designs d ON d.id = s.design_id AND d.deleted_at IS NULL
       JOIN imd_design_versions v ON v.id = s.version_id
       JOIN projects p ON p.id = d.project_id
      WHERE s.organization_id = :org AND s.token_hash = :hash AND s.revoked_at IS NULL AND s.expires_at > now()`,
    { org, hash: hashToken(token) }
  );
  if (!r) return null;
  if (countView) await select(`UPDATE imd_share_links SET view_count = view_count + 1, last_viewed_at = now() WHERE organization_id = :org AND id = :id RETURNING id`, { org, id: r.link_id });
  return {
    link_id: r.link_id as string,
    design_id: r.design_id as string,
    design_name: r.design_name as string,
    project_id: r.project_id as string,
    client_name: (r.client_name as string) || '',
    company: (r.company as string) || '',
    version_no: Number(r.version_no),
    version_label: (r.version_label as string) || '',
    boq: r.boq as Boq,
    allow_response: Boolean(r.allow_response),
    expires_at: iso(r.expires_at) || '',
    response: (r.response as ShareLink['response']) || null,
    response_note: (r.response_note as string) || '',
    responder_name: (r.responder_name as string) || '',
    responded_at: iso(r.responded_at),
    design_created_by: (r.design_created_by as string) || null
  };
}

export interface ShareResponse {
  response: 'approved' | 'changes_requested';
  name: string;
  note: string;
}

/**
 * What to record for a client's answer. Choosing a finish level other than the
 * proposal's is a change request that names it: the version's own prices are
 * frozen, so it cannot be approved at another price.
 */
export function readShareResponse(view: Pick<PublicShareView, 'allow_response' | 'response' | 'boq'>, input: { response: string; name: string; note: string; level?: string }): ShareResponse {
  if (!view.allow_response) throw new ImdError('This link is view-only.');
  if (view.response) throw new ImdError('A response has already been recorded on this link.');
  const response = input.response === 'approved' ? 'approved' : input.response === 'changes_requested' ? 'changes_requested' : null;
  if (!response) throw new ImdError('Choose approve or request changes.');
  const name = input.name.trim().slice(0, 160);
  if (!name) throw new ImdError('Enter your name.');
  let note = input.note.trim();
  if (input.level) {
    const levels = view.boq.levels;
    const level = LEVELS.find((l) => l === input.level);
    if (!levels || !level) throw new ImdError('That finish level is not part of this proposal.');
    if (level !== levels.chosen) {
      if (response === 'approved') throw new ImdError(`This proposal does not use the ${LEVEL_LABEL[level]} finishes. Ask for them instead of approving.`);
      const total = levels.totals[LEVELS.indexOf(level)].grand_total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      note = `Please use the ${LEVEL_LABEL[level]} finishes (₹${total} with GST).${note ? `\n${note}` : ''}`;
    }
  }
  note = note.slice(0, 4000);
  if (response === 'changes_requested' && !note) throw new ImdError('Describe the changes you would like.');
  return { response, name, note };
}

/** Client approves or asks for changes — once per link. Returns what was recorded. */
export async function respondToShare(view: PublicShareView, input: { response: string; name: string; note: string; level?: string }): Promise<ShareResponse> {
  const { response, name, note } = readShareResponse(view, input);
  const org = await sqlOrgId('imd share respond');
  const rows = await select<{ id: string }>(
    `UPDATE imd_share_links SET response = :response, response_note = :note, responder_name = :name, responded_at = now()
      WHERE organization_id = :org AND id = :id AND response IS NULL RETURNING id`,
    { org, id: view.link_id, response, note, name }
  );
  if (!rows[0]) throw new ImdError('A response has already been recorded on this link.');
  await select(`UPDATE imd_designs SET status = :response, updated_at = now() WHERE organization_id = :org AND id = :did AND status <> 'cancelled' RETURNING id`, { org, did: view.design_id, response });
  return { response, name, note };
}
