import { z } from 'zod';
import type { ChatToolSpec } from './types';

// Tool input schemas are written once in Zod; the provider sees the JSON
// Schema zod v4 generates (built-in, no extra package), and the tool layer
// parses the model's arguments with the same Zod schema — so what the model
// was told and what the server accepts cannot drift.

export function toolSpecFromZod(name: string, description: string, schema: z.ZodObject): ChatToolSpec {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Record<string, unknown>;
  delete json.$schema;
  return { name, description, parameters: json };
}

export type ParsedArgs<T> = { ok: true; value: T } | { ok: false; error: 'invalid_json' | 'invalid_args' };

/** Never throws; the model's raw argument text is untrusted input. */
export function parseToolArgs<S extends z.ZodType>(schema: S, raw: string): ParsedArgs<z.infer<S>> {
  let value: unknown;
  try {
    value = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: 'invalid_args' };
}
