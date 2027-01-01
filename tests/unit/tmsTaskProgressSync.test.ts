import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/db', () => ({
  db: { TmsTask: { findByPk: vi.fn() }, TmsTaskUpdate: { findOne: vi.fn(), create: vi.fn() } },
  isUuid: () => true
}));

import { db } from '../../lib/db';
import { recordTaskUpdate, resolveEngineerAction, tmsTaskStore } from '../../lib/tmsTaskStore';

const findByPk = db.TmsTask.findByPk as unknown as ReturnType<typeof vi.fn>;
const findOne = db.TmsTaskUpdate.findOne as unknown as ReturnType<typeof vi.fn>;

function useTask(status: string, progress: number) {
  const plain: Record<string, unknown> = { id: 't1', status, progress_percent: progress };
  findByPk.mockResolvedValue({
    get: (arg?: unknown) => (typeof arg === 'string' ? plain[arg] : plain),
    update: async (attrs: Record<string, unknown>) => Object.assign(plain, attrs)
  });
  return plain;
}

beforeEach(() => {
  vi.clearAllMocks();
  findOne.mockResolvedValue(null);
});

describe('TMS task: status and progress stay in step', () => {
  it('completing sets 100%', async () => {
    const task = useTask('in_progress', 40);
    await tmsTaskStore.update('t1', { status: 'completed' });
    expect(task.progress_percent).toBe(100);
  });
  it('reopening goes back to the last logged progress', async () => {
    findOne.mockResolvedValue({ get: () => 60 });
    const task = useTask('completed', 100);
    await tmsTaskStore.update('t1', { status: 'in_progress' });
    expect(task.progress_percent).toBe(60);
    expect(task.completion_date).toBeNull();
  });
  it('reopening with nothing logged goes to 0%', async () => {
    const task = useTask('completed', 100);
    await tmsTaskStore.update('t1', { status: 'on_hold' });
    expect(task.progress_percent).toBe(0);
  });
  it('progress sent with the reopening is kept', async () => {
    const task = useTask('completed', 100);
    await recordTaskUpdate({ taskId: 't1', status: 'in_progress', progressPercent: 75, remark: '', updatedByUserId: 'u1' });
    expect(task.progress_percent).toBe(75);
  });
  it('To Do is 0%, and other changes leave progress alone', async () => {
    const task = useTask('in_progress', 40);
    await tmsTaskStore.update('t1', { status: 'on_hold' });
    expect(task.progress_percent).toBe(40);
    await tmsTaskStore.update('t1', { status: 'to_do' });
    expect(task.progress_percent).toBe(0);
  });
  it('editing a completed task without touching status keeps 100%', async () => {
    const task = useTask('completed', 100);
    await tmsTaskStore.update('t1', { remarks: 'note' });
    expect(task.progress_percent).toBe(100);
  });
  it('logging 100% progress completes the task', () => {
    expect(resolveEngineerAction('progress', 100)).toBe('ready_for_review');
    expect(resolveEngineerAction('progress', 99)).toBe('progress');
    expect(resolveEngineerAction('blocked', 100)).toBe('blocked');
  });
});
