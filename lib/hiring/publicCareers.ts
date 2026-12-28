import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { runAsOrg } from '../tenant/context';
import { resolveHostOrganization } from '../tenant/hostOrg';
import { HiringError, HiringNotReadyError } from './db';
import type { ConnectorRecord } from './connectorStore';

// Shared plumbing for the PUBLIC careers routes (/api/public/careers/*).
//
// The organization is the one the request's address points at — the same
// rule the interior design share links use — so a careers page, job feed or
// application only ever resolves inside its own organization. A paused or
// deleted organization has no careers page.

export async function inHostOrg<T>(request: NextRequest, fn: (orgId: string) => Promise<T>): Promise<T | null> {
  const org = await resolveHostOrganization(request.headers.get('host'));
  if (!org || org.status === 'deleted' || org.status === 'suspended') return null;
  return runAsOrg(org.id, () => fn(org.id));
}

/** Same for server components (public pages), which read the host from next/headers. */
export async function inHostOrgForPage<T>(fn: (orgId: string) => Promise<T>): Promise<T | null> {
  const { headers } = await import('next/headers');
  const host = (await headers()).get('host');
  const org = await resolveHostOrganization(host);
  if (!org || org.status === 'deleted' || org.status === 'suspended') return null;
  return runAsOrg(org.id, () => fn(org.id));
}

/** Salted SHA-256 of the applicant's IP: enough to investigate abuse, useless for anything else. */
export function hashIp(ip: string): string | null {
  if (!ip || ip === 'unknown') return null;
  const salt = process.env.HIRING_IP_SALT || process.env.SESSION_SECRET || process.env.AUTH_SECRET || 'matrixiq-hiring';
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex');
}

/** The public origin links are built from: APP_URL, else the request's own. */
export function publicOrigin(request: NextRequest): string {
  const fromEnv = (process.env.APP_URL || '').replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  const proto = request.headers.get('x-forwarded-proto') || request.nextUrl.protocol.replace(':', '') || 'https';
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || request.nextUrl.host;
  return `${proto}://${host}`;
}

/**
 * CORS for the job feed (read-only, public data): any origin may read it.
 * For browser POSTs of an application, only the connector's allowed origins.
 */
export function corsHeaders(request: NextRequest, opts: { connector?: ConnectorRecord | null; write?: boolean } = {}): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': opts.write ? 'POST, OPTIONS' : 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  };
  if (!opts.write) return { ...base, 'Access-Control-Allow-Origin': '*' };
  if (origin && opts.connector?.allowed_origins.includes(origin)) return { ...base, 'Access-Control-Allow-Origin': origin };
  return base;
}

export function publicError(error: unknown, headers: Record<string, string> = {}): NextResponse {
  if (error instanceof HiringError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  if (error instanceof HiringNotReadyError) return NextResponse.json({ error: 'Applications are not open right now. Please try again later.' }, { status: 503, headers });
  console.error('[careers] request failed:', error instanceof Error ? error.message : error);
  return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500, headers });
}

export const NO_STORE = { 'Cache-Control': 'no-store' };
