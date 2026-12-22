// "<org>.<name>" login suggestion for a new employee, kept short.
// Pure — shared by the API route and the tests.

const MAX_NAME_PART = 15;

/** "Ravi Kumar Sharma" -> "ravi.sharma"; too long -> "ravikumarsh.s" style trim. */
export function usernameNamePart(fullName: string): string {
  const words = fullName
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const first = words[0];
  const last = words.length > 1 ? words[words.length - 1] : '';
  const full = last ? `${first}.${last}` : first;
  if (full.length <= MAX_NAME_PART) return full;
  // Too long: first name (trimmed) + last initial.
  const firstShort = first.slice(0, MAX_NAME_PART - (last ? 2 : 0));
  return last ? `${firstShort}.${last[0]}` : firstShort;
}

export function suggestUsername(orgSlug: string, fullName: string): string {
  const part = usernameNamePart(fullName);
  return part ? `${orgSlug.toLowerCase()}.${part}` : '';
}
