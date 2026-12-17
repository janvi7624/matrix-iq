import { CustomFieldDef, CustomFieldType } from './types';

// Field-definition parsing for Custom Modules, shared by the create and
// update routes. Lives here because a Next.js route file may only export
// its HTTP handlers and route config.

const VALID_TYPES: CustomFieldType[] = ['text', 'number', 'currency', 'date', 'time', 'dropdown', 'multiselect', 'checkbox', 'radio', 'textarea', 'richtext', 'email', 'phone', 'file', 'image', 'user', 'project', 'product'];

export function parseFields(input: unknown): CustomFieldDef[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((f) => f && typeof f.label === 'string' && f.label.trim())
    .map((f, i) => ({
      id: typeof f.id === 'string' && f.id ? f.id : `f${i}-${Date.now()}`,
      label: f.label.trim(),
      type: VALID_TYPES.includes(f.type) ? f.type : 'text',
      required: Boolean(f.required),
      options: Array.isArray(f.options) ? f.options.filter((o: unknown): o is string => typeof o === 'string' && o.trim().length > 0) : [],
      order: i
    }));
}
