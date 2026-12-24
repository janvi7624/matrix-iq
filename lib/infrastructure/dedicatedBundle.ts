import { Sequelize, type Model, type ModelStatic } from 'sequelize';
import type { ModelBundle } from './controlPlane';
import type { DatabaseTarget } from './databaseConfigStore';
import { resolveSecret } from './secrets';
import { checkTarget, localTargetsAllowed } from './targetGuard';
import { installTenantScoping } from '../tenant/scoping';
import { installDeleteAudit } from '../deleteAudit';
import { installWriteGuard } from './writeLocks';

// One organization's dedicated database as a full model bundle — the same 103
// models, associations and hooks as the shared database (db/modelBundle.js),
// on its own Sequelize instance and pool.
//
// Nothing secret is held by the instance: on EVERY new connection
// (beforeConnect) the host is resolved and checked again (lib/infrastructure/
// targetGuard.ts) and pinned to the checked IP, and the password is a
// function pg calls while authenticating, which resolves the secret reference
// at that moment. Sequelize logging is off for these instances.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pg = require('pg');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createModelBundle } = require('../../db/modelBundle.js') as { createModelBundle(s: Sequelize, S: typeof Sequelize): ModelBundle };

export interface DedicatedHandle {
  bundle: ModelBundle;
  close(): Promise<void>;
}

export interface ConnectEvents {
  onConnectFailure(): void;
  onConnectSuccess(): void;
}

type SslOptions = false | { rejectUnauthorized: boolean; servername?: string; ca?: string };

function sslOptions(target: DatabaseTarget): SslOptions {
  if (target.tlsMode === 'disable') return false;
  if (target.tlsMode === 'require') return { rejectUnauthorized: false };
  return { rejectUnauthorized: true, servername: target.host };
}

function modelsOf(bundle: ModelBundle): ModelStatic<Model>[] {
  return Object.entries(bundle)
    .filter(([key, v]) => key !== 'sequelize' && key !== 'Sequelize' && typeof v === 'function' && 'getTableName' in v)
    .map(([, v]) => v as ModelStatic<Model>);
}

/** Connection options for a target (no secret in them). Exported for tests. */
export function dedicatedSequelizeOptions(target: DatabaseTarget) {
  return {
    host: target.host,
    port: target.port,
    dialect: 'postgres' as const,
    dialectModule: pg,
    logging: false as const,
    dialectOptions: {
      ssl: sslOptions(target),
      statement_timeout: target.statementTimeoutMs,
      idle_in_transaction_session_timeout: Math.max(target.statementTimeoutMs * 2, 60000),
      connectionTimeoutMillis: 10000,
      application_name: 'matrixiq'
    },
    pool: { max: target.poolMax, min: 0, idle: 30000, acquire: 15000, evict: 10000 }
  };
}

/**
 * A bare Sequelize instance for a dedicated database (no models) — the
 * copier's target connection, and the base of every dedicated bundle.
 */
export function createDedicatedSequelize(target: DatabaseTarget, events: ConnectEvents = { onConnectFailure: () => undefined, onConnectSuccess: () => undefined }): Sequelize {
  const sequelize = new Sequelize(target.database, target.username, undefined, dedicatedSequelizeOptions(target));
  const password = () => resolveSecret(target.secretRef, target.orgId);

  sequelize.addHook('beforeConnect', async (config) => {
    const pinned = await checkTarget(target.host, target.port, {
      allowPrivateNetwork: target.allowPrivateNetwork,
      allowLocal: localTargetsAllowed()
    });
    const c = config as unknown as { host: string; password: unknown; dialectOptions: { ssl: SslOptions } };
    c.host = pinned.address;
    c.password = password;
    if (target.caCertRef && c.dialectOptions.ssl) {
      c.dialectOptions.ssl.ca = await resolveSecret(target.caCertRef, target.orgId);
    }
  });

  // Connection outcomes feed the registry's circuit breaker.
  const manager = (sequelize as unknown as { connectionManager: { _connect?: (config: unknown) => Promise<unknown> } }).connectionManager;
  const connect = manager._connect?.bind(manager);
  if (connect) {
    manager._connect = async (config: unknown) => {
      try {
        const connection = await connect(config);
        events.onConnectSuccess();
        return connection;
      } catch (err) {
        events.onConnectFailure();
        throw err;
      }
    };
  }
  // Organization write locks (lib/infrastructure/writeLocks.ts): a dedicated
  // database refuses writes only while its organization is being migrated.
  installWriteGuard(sequelize as never, false);
  return sequelize;
}

export function createDedicatedBundle(target: DatabaseTarget, events: ConnectEvents): DedicatedHandle {
  const sequelize = createDedicatedSequelize(target, events);
  const bundle = createModelBundle(sequelize, Sequelize);
  const models = modelsOf(bundle);
  installTenantScoping(models);
  installDeleteAudit(models);
  return { bundle, close: () => sequelize.close() };
}
