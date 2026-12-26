import type { NextResponse } from 'next/server';
import { deny } from '../http';
import { DiscoveryError, type DiscoveryErrorCode } from './types';

const STATUS: Record<DiscoveryErrorCode, number> = { not_configured: 503, city_not_found: 404, busy: 503, unavailable: 502 };

/** A reply for the failures discovery expects; null for anything else. */
export function discoveryErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof DiscoveryError) return deny(STATUS[error.code], error.message);
  const e = error as { parent?: { code?: string }; original?: { code?: string } } | null;
  if ((e?.parent?.code ?? e?.original?.code) === '42P01') return deny(503, 'Company search is not set up on this database yet.');
  return null;
}
