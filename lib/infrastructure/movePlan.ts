// What the "Move all data" buttons would move for an organization, and why
// not (docs/enterprise-saas-audit.md §30). Pure, no imports: the platform page
// uses it too. Unit tested.

export type MoveDirection = 'to_own' | 'to_nanta';

export interface MoveState {
  database: { mode: 'shared' | 'dedicated'; status: string; version: number };
  storage: { mode: string; status: string; activatedAt: string | null; version: number };
  migration: {
    id: string;
    status: string;
    step: string;
    error: string | null;
    runningHere: boolean;
    rowsCopied?: number;
    /** Live, while it runs on this server. */
    progress?: { phase: string; tablesDone: number; tablesTotal: number; currentTable: string | null; rows: number } | null;
  } | null;
  fileMove: {
    id: string;
    direction: MoveDirection;
    status: 'running' | 'done' | 'failed';
    step: string;
    filesTotal: number;
    filesCopied: number;
    filesSkipped: number;
    bytesCopied?: number;
    message: string | null;
    error: string | null;
    createdAt: string;
    runningHere: boolean;
  } | null;
  fileMovesAvailable: boolean;
  routingEnabled: boolean;
}

export interface MovePlan {
  database: boolean;
  files: boolean;
  /** Why a part is not moved — shown under the button. */
  reasons: string[];
}

const OPEN = ['running', 'verified', 'cut_over', 'rolling_back'];

export function moveDirection(value: unknown): MoveDirection | null {
  return value === 'to_own' || value === 'to_nanta' ? value : null;
}

/** The data was copied back to NANTA and verified; someone has to choose which database to use. Pure. */
export function awaitingSwitchChoice(state: MoveState): boolean {
  const m = state.migration;
  return !!m && m.status === 'cut_over' && m.step === 'copied_back';
}

/** Is a database or file move still working? Pure. */
export function moveInProgress(state: MoveState): boolean {
  const m = state.migration;
  // runningHere: the run is still going on this server even when the status alone doesn't say so —
  // e.g. "Move all data" switching over right after the copy verified (status 'verified').
  const dbBusy = !!m && (m.runningHere || m.status === 'running' || (m.status === 'rolling_back' && !m.error));
  return dbBusy || state.fileMove?.status === 'running';
}

export function movePlan(state: MoveState, direction: MoveDirection): MovePlan {
  const reasons: string[] = [];
  const { database: db, storage, migration: m, fileMove: f } = state;
  const ownDb = db.mode === 'dedicated' && db.version > 0;
  const ownFiles = storage.mode !== 'shared' && storage.version > 0;
  const filesBusy = f?.status === 'running';
  let database = false;
  let files = false;

  if (direction === 'to_own') {
    if (!ownDb) reasons.push('Database: no own database is set up.');
    else if (db.status === 'active') reasons.push('Database: already in the organization’s database.');
    else if (m && OPEN.includes(m.status)) reasons.push('Database: a move is in progress.');
    else if (db.status !== 'ready') reasons.push('Database: test the connection first — it must show Ready (schema up to date).');
    else if (!state.routingEnabled) reasons.push('Database: DEDICATED_DATABASES is off on this server.');
    else database = true;

    if (!ownFiles) reasons.push('Files: no own file storage is set up.');
    else if (!state.fileMovesAvailable) reasons.push('Files: NANTA keeps files in the database here (FILE_STORAGE is not s3); they move with the database.');
    else if (filesBusy) reasons.push('Files: a move is in progress.');
    else if (storage.status === 'active' && f?.direction === 'to_own' && f.status === 'done') reasons.push('Files: already in the organization’s bucket.');
    else files = true;
  } else {
    const retry = m?.status === 'rolling_back' && !!m.error && !m.runningHere;
    if (m?.status === 'cut_over' && m.step === 'copied_back') reasons.push('Database: already copied to NANTA — choose below whether to switch to NANTA’s database or keep theirs.');
    else if (m?.status === 'cut_over' || retry) database = true;
    else if (m?.status === 'rolling_back') reasons.push('Database: moving back is in progress.');
    else reasons.push('Database: already in NANTA’s database.');

    if (!storage.activatedAt) reasons.push('Files: already with NANTA.');
    else if (!state.fileMovesAvailable) reasons.push('Files: FILE_STORAGE is not s3 on this server, so files can’t be copied back automatically.');
    else if (filesBusy) reasons.push('Files: a move is in progress.');
    else files = true;
  }
  return { database, files, reasons };
}
