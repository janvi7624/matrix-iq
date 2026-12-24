import { describe, expect, it } from 'vitest';
import { awaitingSwitchChoice, moveDirection, moveInProgress, movePlan, type MoveState } from '../../lib/infrastructure/movePlan';

// What the "Move all data" buttons move, and why not (docs/enterprise-saas-audit.md §30).

function state(over: Partial<MoveState> = {}): MoveState {
  return {
    database: { mode: 'dedicated', status: 'ready', version: 2 },
    storage: { mode: 'customer_s3', status: 'verified', activatedAt: null, version: 1 },
    migration: null,
    fileMove: null,
    fileMovesAvailable: true,
    routingEnabled: true,
    ...over
  };
}

describe('move to their storage', () => {
  it('moves the database once it is Ready, and the files once storage is saved', () => {
    expect(movePlan(state(), 'to_own')).toEqual({ database: true, files: true, reasons: [] });
  });

  it('moves only what is set up, and says why the rest is not moved', () => {
    const onlyDb = movePlan(state({ storage: { mode: 'shared', status: 'draft', activatedAt: null, version: 0 } }), 'to_own');
    expect(onlyDb).toMatchObject({ database: true, files: false });
    expect(onlyDb.reasons).toEqual(['Files: no own file storage is set up.']);
    const onlyFiles = movePlan(state({ database: { mode: 'shared', status: 'draft', version: 0 } }), 'to_own');
    expect(onlyFiles).toMatchObject({ database: false, files: true });
    expect(onlyFiles.reasons[0]).toMatch(/no own database/);
  });

  it('the database waits for a passing connection test, routing, and no open move', () => {
    expect(movePlan(state({ database: { mode: 'dedicated', status: 'error', version: 2 } }), 'to_own').reasons[0]).toMatch(/test the connection first/);
    expect(movePlan(state({ database: { mode: 'dedicated', status: 'validated', version: 2 } }), 'to_own').database).toBe(false);
    expect(movePlan(state({ routingEnabled: false }), 'to_own').reasons[0]).toMatch(/DEDICATED_DATABASES/);
    const open = { id: 'm', status: 'verified', step: 'x', error: null, runningHere: false };
    expect(movePlan(state({ migration: open }), 'to_own').reasons[0]).toMatch(/in progress/);
    expect(movePlan(state({ database: { mode: 'dedicated', status: 'active', version: 3 } }), 'to_own').reasons[0]).toMatch(/already/);
  });

  it('files need S3 on NANTA’s side and are not moved twice', () => {
    expect(movePlan(state({ fileMovesAvailable: false }), 'to_own').reasons).toContain('Files: NANTA keeps files in the database here (FILE_STORAGE is not s3); they move with the database.');
    const done = { id: 'f', direction: 'to_own' as const, status: 'done' as const, step: 'done', filesTotal: 1, filesCopied: 1, filesSkipped: 0, message: '', error: null, createdAt: '', runningHere: false };
    const moved = state({ storage: { mode: 'customer_s3', status: 'active', activatedAt: 'x', version: 1 }, fileMove: done });
    expect(movePlan(moved, 'to_own').files).toBe(false);
    // Activated by hand without a move: the old files are still copied.
    expect(movePlan({ ...moved, fileMove: null }, 'to_own').files).toBe(true);
    // A failed move can be started again.
    expect(movePlan({ ...moved, fileMove: { ...done, status: 'failed' } }, 'to_own').files).toBe(true);
  });
});

describe('move back to NANTA', () => {
  const cutOver = { id: 'm', status: 'cut_over', step: 'retaining_source', error: null, runningHere: false };

  it('rolls the database back after a cut-over and copies files back from their bucket', () => {
    expect(movePlan(state({ migration: cutOver, storage: { mode: 'customer_s3', status: 'active', activatedAt: 'x', version: 1 } }), 'to_nanta')).toEqual({ database: true, files: true, reasons: [] });
  });

  it('a failed move back can be retried; one still running cannot be started twice', () => {
    expect(movePlan(state({ migration: { ...cutOver, status: 'rolling_back', error: 'boom' } }), 'to_nanta').database).toBe(true);
    expect(movePlan(state({ migration: { ...cutOver, status: 'rolling_back', error: 'boom', runningHere: true } }), 'to_nanta').database).toBe(false);
    expect(movePlan(state({ migration: { ...cutOver, status: 'rolling_back' } }), 'to_nanta').reasons[0]).toMatch(/in progress/);
  });

  it('once copied back, waits for a choice instead of offering to copy again', () => {
    const copied = state({ migration: { ...cutOver, step: 'copied_back' } });
    expect(awaitingSwitchChoice(copied)).toBe(true);
    expect(awaitingSwitchChoice(state({ migration: cutOver }))).toBe(false);
    const plan = movePlan(copied, 'to_nanta');
    expect(plan.database).toBe(false);
    expect(plan.reasons[0]).toMatch(/already copied to NANTA — choose below/);
    expect(moveInProgress(copied)).toBe(false);
  });

  it('nothing to bring back when the data is already with NANTA', () => {
    const plan = movePlan(state(), 'to_nanta');
    expect(plan).toMatchObject({ database: false, files: false });
    expect(plan.reasons).toEqual(['Database: already in NANTA’s database.', 'Files: already with NANTA.']);
  });
});

describe('helpers', () => {
  it('accepts only the two directions', () => {
    expect(moveDirection('to_own')).toBe('to_own');
    expect(moveDirection('to_nanta')).toBe('to_nanta');
    expect(moveDirection('to_dedicated')).toBeNull();
    expect(moveDirection(undefined)).toBeNull();
  });

  it('a move is in progress while copying, moving back (until it fails), or copying files', () => {
    expect(moveInProgress(state())).toBe(false);
    expect(moveInProgress(state({ migration: { id: 'm', status: 'running', step: 'copy', error: null, runningHere: true } }))).toBe(true);
    expect(moveInProgress(state({ migration: { id: 'm', status: 'rolling_back', step: 'x', error: 'boom', runningHere: false } }))).toBe(false);
    expect(moveInProgress(state({ migration: { id: 'm', status: 'verified', step: 'x', error: null, runningHere: false } }))).toBe(false);
    // Verified but still switching over on this server ("Move all data"): keep polling.
    expect(moveInProgress(state({ migration: { id: 'm', status: 'verified', step: 'awaiting_cutover', error: null, runningHere: true } }))).toBe(true);
    const f = { id: 'f', direction: 'to_own' as const, status: 'running' as const, step: 'copy', filesTotal: 3, filesCopied: 1, filesSkipped: 0, message: null, error: null, createdAt: '', runningHere: true };
    expect(moveInProgress(state({ fileMove: f }))).toBe(true);
  });
});
