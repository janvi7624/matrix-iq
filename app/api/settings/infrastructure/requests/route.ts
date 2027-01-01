import { NextResponse } from 'next/server';

// Switched off: organizations no longer see or request infrastructure —
// NANTA TECH manages it from the Platform.
export async function POST() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
