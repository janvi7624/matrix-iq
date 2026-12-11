import type { Model, ModelStatic } from 'sequelize';

// Records WHO moved a record to Trash, for every soft-deletable (paranoid)
// model, in one place.
//
// Trash's "Deleted by" column reads the audit log; most delete routes never
// wrote an entry (projects, quotations, delivery challans, demos, TMS tasks,
// materials, departments…), so Trash showed "Unknown" for them. Instead of
// patching each route, a soft delete anywhere now writes one audit row with
// the signed-in user taken from the request's session cookie. Outside a
// request (jobs, scripts) there is no user, and nothing is written.
// Hard deletes (force: true — "Delete permanently") are not logged here.

interface Actor {
  username: string;
  role: string;
  id: string;
}

async function currentActor(): Promise<Actor | null> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    const { SESSION_COOKIE, verifySessionToken } = await import('./auth');
    const session = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
    return session ? { username: session.username, role: String(session.role), id: session.sub } : null;
  } catch {
    return null; // not inside a request
  }
}

const entityType = (model: ModelStatic<Model>) => model.name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

async function writeDeleteAudit(model: ModelStatic<Model>, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const actor = await currentActor();
  if (!actor) return;
  try {
    const AuditLog = model.sequelize?.models.AuditLog;
    if (!AuditLog) return;
    const at = new Date();
    await AuditLog.bulkCreate(
      ids.map((id) => ({
        at,
        by: actor.username,
        actor_id: /^[0-9a-f-]{36}$/i.test(actor.id) ? actor.id : null,
        role: actor.role,
        entity_type: entityType(model),
        entity_id: id,
        action: 'Moved to Trash (deleted)',
        previous_status: '',
        new_status: '',
        remarks: '',
        ip: ''
      })) as never
    );
  } catch {
    // Never let audit logging break the delete itself.
  }
}

type DestroyOptions = { force?: boolean; where?: unknown; transaction?: unknown; __deleteAuditIds?: string[] };

export function installDeleteAudit(models: ModelStatic<Model>[]): void {
  for (const model of models) {
    const paranoid = (model as unknown as { options?: { paranoid?: boolean } }).options?.paranoid;
    if (!paranoid || model.name === 'AuditLog') continue;

    // instance.destroy()
    model.addHook('afterDestroy', 'deleteAudit', async (instance: Model, options: DestroyOptions) => {
      if (options?.force) return;
      const id = instance.get('id');
      if (id) await writeDeleteAudit(model, [String(id)]);
    });

    // Model.destroy({ where }) — find the ids first, log them after.
    model.addHook('beforeBulkDestroy', 'deleteAudit', async (options: DestroyOptions) => {
      if (options?.force || !options?.where) return;
      try {
        const rows = await model.findAll({ where: options.where as never, attributes: ['id'], transaction: options.transaction as never });
        options.__deleteAuditIds = rows.map((r) => String(r.get('id')));
      } catch {
        options.__deleteAuditIds = [];
      }
    });
    model.addHook('afterBulkDestroy', 'deleteAudit', async (options: DestroyOptions) => {
      if (options?.force) return;
      await writeDeleteAudit(model, options.__deleteAuditIds ?? []);
    });
  }
}
