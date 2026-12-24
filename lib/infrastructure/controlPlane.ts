import { QueryTypes, type Model, type ModelStatic, type Sequelize, type Transaction } from 'sequelize';
import { runUnscoped } from '../tenant/context';

// The control plane: the shared database's own connection, never routed
// (docs/enterprise-saas-audit.md §4.4). Organizations, platform_* tables and
// the infrastructure tables live here whatever database an organization's
// data is in.
//
// This module does NOT import lib/db.ts (which routes): the router depends on
// it, so it loads the shared bundle itself, through the same process-wide
// global lib/db.ts uses.

export interface ModelBundle {
  sequelize: Sequelize;
  Sequelize: typeof import('sequelize').Sequelize;
  [modelName: string]: ModelStatic<Model> | Sequelize | typeof import('sequelize').Sequelize;
}

declare global {
  var __nantaDb: ModelBundle | undefined;
}

/** The shared database's model bundle, loaded once per process. */
export function sharedBundle(): ModelBundle {
  if (!globalThis.__nantaDb) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    globalThis.__nantaDb = require('../../db/models');
  }
  return globalThis.__nantaDb as ModelBundle;
}

export function controlPlaneSequelize(): Sequelize {
  return sharedBundle().sequelize;
}

/** A SELECT (or RETURNING statement) on the control plane, outside any organization. */
export async function controlPlaneSelect<T>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return (await runUnscoped(() => controlPlaneSequelize().query(sql, { replacements, type: QueryTypes.SELECT, transaction }))) as T[];
}
