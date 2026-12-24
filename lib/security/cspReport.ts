// Reduces a CSP violation report to one safe log line per violation
// (docs/enterprise-saas-audit.md §17). Handles both formats browsers send:
// the legacy { "csp-report": {...} } (report-uri) and the Reporting API
// array [{ type: "csp-violation", body: {...} }]. Pure.

const MAX_REPORTS = 10;

function originOf(value: unknown): string {
  if (typeof value !== 'string' || !value) return '-';
  if (/^(inline|eval|data|blob|self|wasm-eval|trusted-types-policy)$/i.test(value)) return value.toLowerCase();
  try {
    const u = new URL(value);
    return u.protocol === 'data:' || u.protocol === 'blob:' ? u.protocol.slice(0, -1) : u.origin;
  } catch {
    return '-';
  }
}

function pathOf(value: unknown): string {
  if (typeof value !== 'string' || !value) return '-';
  try {
    return new URL(value).pathname.slice(0, 200);
  } catch {
    return '-';
  }
}

const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/[^\w\- ']/g, '').slice(0, 60) : '-') || '-';

export function summarizeCspReport(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const bodies: Record<string, unknown>[] = [];
  if (Array.isArray(parsed)) {
    for (const r of parsed.slice(0, MAX_REPORTS)) {
      const body = (r as { body?: unknown })?.body;
      if (body && typeof body === 'object') bodies.push(body as Record<string, unknown>);
    }
  } else if (parsed && typeof parsed === 'object' && (parsed as Record<string, unknown>)['csp-report']) {
    bodies.push((parsed as Record<string, Record<string, unknown>>)['csp-report']);
  }
  return bodies.map((b) => {
    const directive = clean(b.effectiveDirective ?? b['effective-directive'] ?? b['violated-directive']);
    const blocked = originOf(b.blockedURL ?? b['blocked-uri']);
    const page = pathOf(b.documentURL ?? b['document-uri']);
    const disposition = clean(b.disposition ?? 'report');
    return `${disposition} ${directive} blocked=${blocked} page=${page}`;
  });
}
