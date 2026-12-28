import { z } from 'zod';
import { CHAT_SCREENS, isChatScreen, type ChatScreenKey } from '../../screens';
import { mayOpenScreen } from './moduleGate';
import { ScreenNotSetUp, ScreenRefused, SCREEN_READERS } from './screenReaders';
import { recordCard, type ChatTool, type ToolContext, type ToolResult } from './types';

// look_up: one read-only tool for every screen in lib/chat/screens.ts that is
// switched on for chat AND open to this person. Built per person, so the AI is
// never even told about a screen they cannot open.
//   module gate → the screen's own route (screenReaders.ts) → filter → allowlist.

export const LOOK_UP = 'look_up';
/** What is saved with an answer, so losing one screen hides only answers that used it. */
export const lookUpName = (key: ChatScreenKey) => `${LOOK_UP}:${key}`;

const isoDate = z.iso.date();
const flat = (v: unknown) => String(v ?? '').toLowerCase().replace(/[_\s-]+/g, ' ').trim();

export function lookUpTool(open: string[]): ChatTool | null {
  const keys = open.filter(isChatScreen);
  if (!keys.length) return null;
  const schema = z.object({
    screen: z.enum(keys as [ChatScreenKey, ...ChatScreenKey[]]).describe(keys.map((k) => `${k}: ${CHAT_SCREENS[k].help}`).join(' ')),
    query: z.string().trim().max(100).optional().describe('Words to find in the record: a name, company, number, item or city. Leave out to list everything'),
    status: z.string().trim().max(40).optional().describe('Exact status, as shown in statusCounts of an earlier result'),
    from: isoDate.optional().describe('First day, inclusive'),
    to: isoDate.optional().describe('Last day, inclusive'),
    limit: z.number().int().min(1).max(20).default(10)
  });
  const tool: ChatTool<typeof schema> = {
    name: LOOK_UP,
    description: 'Looks up records on one MatrixIQ screen, limited to what this user can open there. Returns matching records, the total, a count per status and, for amounts, the sum in rupees of ALL matching records.',
    module: 'screens',
    opensWith: keys,
    covers: keys.map(lookUpName),
    schema,
    run: (ctx, input) => lookUp(ctx, input)
  };
  return tool as unknown as ChatTool;
}

interface Input {
  screen: ChatScreenKey;
  query?: string;
  status?: string;
  from?: string;
  to?: string;
  limit: number;
}

export async function lookUp(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { screen, query, status, from, to } = input;
  const def = CHAT_SCREENS[screen];
  const name = lookUpName(screen);
  const noAccess: ToolResult = { data: { asOf: ctx.asOf, screen: def.label, noAccess: true }, refs: [], summary: { name, count: 0, total: null } };
  // The routes trust the role in the session cookie; chat trusts only the live
  // one. If they differ (role just changed), the person must sign in again.
  if (!ctx.session || ctx.session.role !== ctx.viewer.roleKey) return noAccess;
  if (!(await mayOpenScreen(ctx.viewer, screen))) return noAccess;

  const reader = SCREEN_READERS[screen];
  let read;
  try {
    read = await reader.load(ctx, { query: query || undefined, from, to });
  } catch (error) {
    if (error instanceof ScreenRefused) return noAccess;
    if (error instanceof ScreenNotSetUp) return { data: { asOf: ctx.asOf, screen: def.label, notSetUp: true, shown: 0, total: 0 }, refs: [recordCard('screen', screen, `Open ${def.label}`)], summary: { name, count: 0, total: 0 } };
    throw error;
  }
  const all = read.rows.map((r) => Object.fromEntries(Object.entries(reader.fields).map(([k, f]) => [k, f(r)])));

  // Only allowlisted text is searched: a hidden field must not be findable either.
  const words = flat(query).split(' ').filter(Boolean);
  const found = all.filter((r) => {
    if (words.length) {
      const hay = flat(Object.values(r).filter((v) => typeof v === 'string').join(' '));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    const day = reader.date ? r[reader.date] : null;
    if (reader.date && (from || to)) return typeof day === 'string' && (!from || day >= from) && (!to || day <= to);
    return true;
  });
  const statusCounts: Record<string, number> = {};
  if (reader.status) for (const r of found) statusCounts[String(r[reader.status] ?? 'none')] = (statusCounts[String(r[reader.status] ?? 'none')] ?? 0) + 1;
  const matching = status && reader.status ? found.filter((r) => flat(r[reader.status!]) === flat(status)) : found;
  if (reader.date) matching.sort((a, b) => String(b[reader.date!] ?? '').localeCompare(String(a[reader.date!] ?? '')));
  const items = matching.slice(0, input.limit);
  const sum = (field: string) => Math.round(matching.reduce((n, r) => n + (Number(r[field]) || 0), 0) * 100) / 100;

  return {
    data: {
      asOf: ctx.asOf,
      screen: def.label,
      shown: items.length,
      total: matching.length,
      ...(read.period && { period: read.period }),
      ...((from || to) && !reader.date && !read.period && { datesIgnored: true }),
      ...(status && !reader.status && { statusIgnored: true }),
      ...(reader.status && { statusCounts }),
      ...(reader.sum && { sumInr: Object.fromEntries(reader.sum.map((f) => [f, sum(f)])) }),
      items
    },
    refs: [recordCard('screen', screen, `Open ${def.label}`)],
    summary: { name, count: items.length, total: matching.length }
  };
}
