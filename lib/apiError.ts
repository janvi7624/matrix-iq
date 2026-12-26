import { NextResponse } from 'next/server';

// Without this, an unhandled throw in a route handler (e.g. a Postgres
// constraint violation, or Supabase Storage rejecting because
// SUPABASE_SERVICE_ROLE_KEY isn't set) surfaces as a bare framework 500 with
// no detail in the response body — hard to diagnose from the client. This
// turns any thrown error into a JSON response with a real message, while
// still logging the full error server-side for the app's own logs.
export function apiErrorResponse(error: unknown): NextResponse {
  // A Sequelize error carries the whole statement with its values filled in
  // (names, emails, message text), which must not reach the server log.
  const parent = (error as { parent?: { code?: string; table?: string; constraint?: string } } | null)?.parent;
  if (error instanceof Error && error.name.startsWith('Sequelize')) console.error(error.stack || error.message, { code: parent?.code, table: parent?.table, constraint: parent?.constraint });
  else console.error(error);
  const message = error instanceof Error ? error.message : 'Unexpected server error';
  // Storage being down is not the caller's fault and not a bug in the request
  // — 503 says "try later", and the message is already written for the person
  // reading it (see lib/fileStorage.ts). Matched by name rather than by
  // importing the class, so this file stays free of the storage client and
  // every route that imports it doesn't drag the S3 SDK in.
  if (error instanceof Error && error.name === 'StorageUnavailableError') {
    return NextResponse.json({ error: message }, { status: 503 });
  }
  // A delete/update blocked by a foreign-key constraint (e.g. deleting a
  // user who still has a RESTRICT-protected row pointing at them, such as an
  // assigned general task — see OPSQA-DEF-003) is a real, expected business
  // rule outcome, not a server bug. Left unhandled it surfaced as a raw
  // Postgres constraint message in a bare 500. 409 Conflict says "this is
  // blocked by current state, fix that first" rather than "something broke";
  // matched by name for the same reason as StorageUnavailableError above —
  // this file stays free of a direct Sequelize import.
  if (error instanceof Error && error.name === 'SequelizeForeignKeyConstraintError') {
    return NextResponse.json(
      { error: 'This cannot be deleted because other records still depend on it. Resolve those first.' },
      { status: 409 }
    );
  }
  // The database refused or could not give a connection (e.g. Postgres out of
  // connection slots: "remaining connection slots are reserved for roles with
  // the SUPERUSER attribute" / "too many clients"). Not the caller's fault and
  // the raw driver text means nothing to them — 503 + a plain message.
  if (
    error instanceof Error &&
    (/^Sequelize(Connection|HostNot|InvalidConnection|AccessDenied)/.test(error.name) ||
      /remaining connection slots|too many clients/i.test(message))
  ) {
    return NextResponse.json(
      { error: 'The server is busy and could not reach the database. Please try again in a moment.' },
      { status: 503 }
    );
  }
  // The organization's data is being moved to another database and its
  // writes are paused (lib/infrastructure/writeLocks.ts, audit doc §14). The
  // message is written for the user; 423 Locked says "not now, try again".
  if (error instanceof Error && error.name === 'OrgWriteLockedError') {
    return NextResponse.json({ error: message }, { status: 423 });
  }
  // A business-rule refusal written for the person reading it (e.g. a second
  // version of one quotation being marked Won) — see lib/quotationStore.ts.
  if (error instanceof Error && error.name === 'ConflictError') {
    return NextResponse.json({ error: message }, { status: 409 });
  }
  return NextResponse.json({ error: message }, { status: 500 });
}
