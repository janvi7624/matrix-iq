import { describe, it, expect } from 'vitest';
import {
  AI_ADMIN_ROLES,
  canAdministerAi,
  canApproveKnowledgeForDepartment,
  canViewKnowledgeForDepartment,
  redactRunForViewer,
  redactRunsForViewer,
  type AiRunRow
} from '../../lib/ai/aiAccess';

// Change A. The role list and the run-log redaction, exhaustively, because
// the failure mode is "every manager in the company can read every
// department's customer analyses and change the provider".

const ALL_ROLES = [
  'superadmin',
  'admin',
  'manager',
  'backoffice',
  'user', // Sales
  'marketing',
  'accounts',
  'hr',
  'technical-manager',
  'team-lead',
  'engineer',
  'technician',
  'partner-admin',
  'partner-user'
];

function run(overrides: Partial<AiRunRow> = {}): AiRunRow {
  return {
    id: 'run-1',
    lead_id: 'lead-1',
    department_id: 'dept-robotics',
    purpose: 'lead_analysis',
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    status: 'ok',
    prompt_tokens: 1000,
    completion_tokens: 200,
    total_tokens: 1200,
    cost_usd: '0.004400',
    latency_ms: 1234,
    attempts: 1,
    retrieval_mode: 'full_pack',
    usage_unknown: false,
    error_message: '',
    created_at: '2026-11-18T10:00:00Z',
    output_json: { summary: 'Customer wants 3 units, budget 8 lakh' },
    raw_prompt: 'SYSTEM … <<<UNTRUSTED_INPUT:Conversation>>> we need 3 units …',
    ...overrides
  };
}

describe('change A — AI admin screens are superadmin + admin only', () => {
  it('admits exactly two roles out of fourteen', () => {
    const admitted = ALL_ROLES.filter(canAdministerAi);
    expect(admitted).toEqual(['superadmin', 'admin']);
    expect(AI_ADMIN_ROLES).toEqual(['superadmin', 'admin']);
  });

  it('EXCLUDES manager, which is the whole point', () => {
    // Manager carries manageSettings, manageUsers, manageRoles and
    // manageDepartments (SEED_ROLES in lib/roleStore.ts). Gating on
    // manageSettings would have handed the provider choice, the spend log and
    // the scoring weights to every department manager.
    expect(canAdministerAi('manager')).toBe(false);
  });

  it('excludes partner roles', () => {
    expect(canAdministerAi('partner-admin')).toBe(false);
    expect(canAdministerAi('partner-user')).toBe(false);
  });

  it('refuses an unknown or empty role rather than defaulting open', () => {
    expect(canAdministerAi('')).toBe(false);
    expect(canAdministerAi('ai-admin')).toBe(false);
  });
});

describe('change A — knowledge is scoped to the departments you manage', () => {
  const manager = { role: 'manager', managedDepartmentIds: ['dept-robotics'] };

  it('lets a department manager reach their own department', () => {
    expect(canViewKnowledgeForDepartment(manager, 'dept-robotics')).toBe(true);
  });

  it("refuses another department's knowledge", () => {
    // Two managers editing each other's pricing rules is not hypothetical —
    // knowledge entries carry prices.
    expect(canViewKnowledgeForDepartment(manager, 'dept-av')).toBe(false);
  });

  it('lets an AI admin reach any department', () => {
    const admin = { role: 'admin', managedDepartmentIds: [] };
    expect(canViewKnowledgeForDepartment(admin, 'dept-av')).toBe(true);
    expect(canViewKnowledgeForDepartment(admin, 'dept-robotics')).toBe(true);
  });

  it('refuses a manager who manages nothing', () => {
    expect(canViewKnowledgeForDepartment({ role: 'manager', managedDepartmentIds: [] }, 'dept-av')).toBe(false);
  });

  it('refuses an empty department id rather than matching everything', () => {
    expect(canViewKnowledgeForDepartment(manager, '')).toBe(false);
  });

  it('approving has the same scope as viewing, for now', () => {
    expect(canApproveKnowledgeForDepartment(manager, 'dept-robotics')).toBe(true);
    expect(canApproveKnowledgeForDepartment(manager, 'dept-av')).toBe(false);
  });
});

describe("change A — the run log must not leak another department's output", () => {
  it('gives an AI admin the full payload', () => {
    const out = redactRunForViewer(run(), { role: 'admin', managedDepartmentIds: [] });
    expect(out.output_json).toEqual({ summary: 'Customer wants 3 units, budget 8 lakh' });
    expect(out.redacted).toBeUndefined();
  });

  it("gives a department manager their OWN department's payload", () => {
    const out = redactRunForViewer(run(), { role: 'manager', managedDepartmentIds: ['dept-robotics'] });
    expect(out.output_json).toBeDefined();
  });

  it("withholds another department's payload but KEEPS the metadata", () => {
    const out = redactRunForViewer(run(), { role: 'manager', managedDepartmentIds: ['dept-av'] });

    expect(out.output_json).toBeUndefined();
    expect(out.redacted).toContain('AI administrators');
    // The log still answers the operational question — 40 calls, $2.10, 3
    // failures — without exposing anybody's enquiry.
    expect(out.cost_usd).toBe('0.004400');
    expect(out.status).toBe('ok');
    expect(out.total_tokens).toBe(1200);
    expect(out.provider).toBe('anthropic');
  });

  it('NEVER returns raw_prompt, to anyone', () => {
    // It holds the whole prompt including the conversation verbatim.
    for (const viewer of [
      { role: 'superadmin', managedDepartmentIds: [] },
      { role: 'admin', managedDepartmentIds: [] },
      { role: 'manager', managedDepartmentIds: ['dept-robotics'] },
      { role: 'user', managedDepartmentIds: [] }
    ]) {
      const out = redactRunForViewer(run(), viewer) as Record<string, unknown>;
      expect('raw_prompt' in out).toBe(false);
    }
  });

  it('withholds a payload whose department is null from a non-admin', () => {
    // Eval runs carry no department. Nobody below admin owns them.
    const out = redactRunForViewer(run({ department_id: null }), {
      role: 'manager',
      managedDepartmentIds: ['dept-robotics']
    });
    expect(out.output_json).toBeUndefined();
  });

  it('redacts per row, not per request', () => {
    const rows = [run({ id: 'a', department_id: 'dept-robotics' }), run({ id: 'b', department_id: 'dept-av' })];
    const out = redactRunsForViewer(rows, { role: 'manager', managedDepartmentIds: ['dept-robotics'] });

    expect(out[0].output_json).toBeDefined();
    expect(out[1].output_json).toBeUndefined();
    expect(out).toHaveLength(2);
  });

  it('withholds from a plain Sales viewer who manages nothing', () => {
    const out = redactRunForViewer(run(), { role: 'user', managedDepartmentIds: [] });
    expect(out.output_json).toBeUndefined();
  });
});
