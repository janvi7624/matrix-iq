import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { runUnscoped } from '../../tenant/context';

// The copier's view of a database: SELECT, statement, transaction. Always
// unscoped (control-plane work that moves one organization's rows on
// purpose). An interface so the engine is tested without a database.

export interface QueryOptions {
  replacements?: Record<string, unknown>;
  bind?: unknown[];
}

export interface Conn {
  readonly label: string;
  select<T>(sql: string, options?: QueryOptions): Promise<T[]>;
  exec(sql: string, options?: QueryOptions): Promise<void>;
  transaction<T>(fn: (conn: Conn) => Promise<T>): Promise<T>;
}

export function sequelizeConn(sequelize: Sequelize, label: string, transaction?: Transaction): Conn {
  return {
    label,
    select: <T>(sql: string, options: QueryOptions = {}) =>
      runUnscoped(() => sequelize.query(sql, { ...options, transaction, type: QueryTypes.SELECT })) as Promise<T[]>,
    exec: async (sql: string, options: QueryOptions = {}) => {
      await runUnscoped(() => sequelize.query(sql, { ...options, transaction }));
    },
    transaction: <T>(fn: (conn: Conn) => Promise<T>) =>
      transaction ? fn(sequelizeConn(sequelize, label, transaction)) : runUnscoped(() => sequelize.transaction((t) => fn(sequelizeConn(sequelize, label, t))))
  };
}
