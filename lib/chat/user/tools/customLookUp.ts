import { z } from 'zod';
import { NextRequest } from 'next/server';
import { prepareFreeText } from '../../../ai/chat/redact';
import type { CustomFieldDef, CustomFieldType } from '../../../types';
import { mayUseModule } from './moduleGate';
import { istDay, type ChatRecord, type ChatTool, type ToolContext, type ToolResult } from './types';

// look_up_custom: reads any module made in Custom Module Builder, so a new one
// is readable in chat as soon as it exists, with no code change. Same path as
// look_up: admin switch → the person's own module access → the module's own
// records route with their cookie → a field allowlist.
//
// The allowlist is worked out from each field's TYPE and LABEL, since nobody
// wrote one by hand: contact, file and free-HTML types are never sent, and
// neither is any field whose label looks private (phone, bank, PAN, salary…).

export const LOOK_UP_CUSTOM = 'look_up_custom';
export const CUSTOM_PREFIX = 'custom:';
/** In openChatModules() when at least one custom module is open: names the topic. */
export const CUSTOM_MARKER = 'custom_modules';
export const lookUpCustomName = (key: string) => `${LOOK_UP_CUSTOM}:${key}`;

const SAFE_TYPES = new Set<CustomFieldType>(['text', 'number', 'currency', 'date', 'time', 'dropdown', 'multiselect', 'checkbox', 'radio', 'textarea', 'user', 'project', 'product']);
const PRIVATE_LABEL = /phone|mobile|whats ?app|e-?mail|address|pin ?code|gst|\bpan\b|aadha?ar|passport|bank|ifsc|account|upi|card|cvv|iban|swift|password|passcode|otp|pin\b|salary|ctc|wage|payroll|birth|\bdob\b|medical|health|cost price|purchase price|margin|secret|token|api key/i;

/** The fields chat may send for this module. */
export function safeCustomFields(fields: CustomFieldDef[]): CustomFieldDef[] {
  return fields.filter((f) => SAFE_TYPES.has(f.type) && !PRIVATE_LABEL.test(f.label)).sort((a, b) => a.order - b.order);
}

function value(f: CustomFieldDef, v: unknown): string | number | boolean | null {
  if (v === null || v === undefined || v === '') return null;
  if (f.type === 'number' || f.type === 'currency') return Number.isFinite(Number(v)) ? Number(v) : null;
  if (f.type === 'checkbox') return !!v;
  if (f.type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null;
  const text = Array.isArray(v) ? v.map(String).join(', ') : typeof v === 'object' ? String((v as Record<string, unknown>).name ?? (v as Record<string, unknown>).label ?? '') : String(v);
  return prepareFreeText(text, f.type === 'textarea' ? 300 : 160) || null;
}

const flat = (v: unknown) => String(v ?? '').toLowerCase().replace(/[_\s-]+/g, ' ').trim();

export function lookUpCustomTool(open: string[]): ChatTool | null {
  const keys = open.filter((k) => k.startsWith(CUSTOM_PREFIX)).map((k) => k.slice(CUSTOM_PREFIX.length));
  if (!keys.length) return null;
  const schema = z.object({
    module: z.enum(keys as [string, ...string[]]).describe('The custom module to read'),
    query: z.string().trim().max(100).optional().describe('Words to find in the record. Leave out to list everything'),
    status: z.string().trim().max(40).optional().describe('Exact status, as shown in statusCounts of an earlier result'),
    limit: z.number().int().min(1).max(20).default(10)
  });
  const tool: ChatTool<typeof schema> = {
    name: LOOK_UP_CUSTOM,
    description: `Looks up records in a custom module your organization built (${keys.join(', ')}), limited to what this user can open. Returns matching records, the total and a count per status. Private fields (contacts, files, bank, salary) are never included.`,
    module: 'custom',
    opensWith: keys.map((k) => CUSTOM_PREFIX + k),
    covers: keys.map(lookUpCustomName),
    schema,
    run: (ctx, input) => lookUpCustom(ctx, input)
  };
  return tool as unknown as ChatTool;
}

export async function lookUpCustom(ctx: ToolContext, input: { module: string; query?: string; status?: string; limit: number }): Promise<ToolResult> {
  const name = lookUpCustomName(input.module);
  const noAccess: ToolResult = { data: { asOf: ctx.asOf, noAccess: true }, refs: [], summary: { name, count: 0, total: 0 } };
  if (!ctx.session || ctx.session.role !== ctx.viewer.roleKey) return noAccess;
  if (!(await mayUseModule(ctx.viewer, CUSTOM_PREFIX + input.module))) return noAccess;

  const { findCustomModuleByKey } = await import('../../../customModuleStore');
  const def = await findCustomModuleByKey(input.module);
  if (!def || !def.enabled) return noAccess;
  const { GET } = await import('@/app/api/custom-modules/[key]/records/route');
  const url = new URL(`/api/custom-modules/${encodeURIComponent(input.module)}/records`, 'http://chat.internal');
  const response = await GET(new NextRequest(url, { headers: { cookie: ctx.session.cookie } }), { params: Promise.resolve({ key: input.module }) });
  if (response.status === 401 || response.status === 403 || response.status === 404) return noAccess;
  if (!response.ok) throw new Error(`custom module answered ${response.status}`);
  const records = (await response.json()) as { status?: string; created_at?: string; values?: Record<string, unknown> }[];
  if (!Array.isArray(records)) throw new Error('unexpected custom module answer');

  const fields = safeCustomFields(def.fields);
  const all = records.map((r) => ({
    ...Object.fromEntries(fields.map((f) => [prepareFreeText(f.label, 60) || f.id, value(f, r.values?.[f.id])])),
    status: r.status ?? null,
    created: istDay(r.created_at)
  }));
  const words = flat(input.query).split(' ').filter(Boolean);
  const found = words.length ? all.filter((r) => words.every((w) => flat(Object.values(r).filter((v) => typeof v === 'string').join(' ')).includes(w))) : all;
  const statusCounts: Record<string, number> = {};
  for (const r of found) statusCounts[String(r.status ?? 'none')] = (statusCounts[String(r.status ?? 'none')] ?? 0) + 1;
  const matching = input.status ? found.filter((r) => flat(r.status) === flat(input.status)) : found;
  matching.sort((a, b) => String(b.created ?? '').localeCompare(String(a.created ?? '')));
  const items = matching.slice(0, input.limit);
  const label = prepareFreeText(def.name, 80) || input.module;
  const card: ChatRecord = { type: 'module', id: CUSTOM_PREFIX + input.module, title: `Open ${label}`, href: `/modules/${encodeURIComponent(input.module)}` };
  return {
    data: { asOf: ctx.asOf, screen: label, shown: items.length, total: matching.length, statusCounts, items },
    refs: [card],
    summary: { name, count: items.length, total: matching.length }
  };
}
