import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Sequelize, DataTypes } from 'sequelize';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// `db` and `sequelize` choose the organization's database on every access
// (lib/infrastructure/databaseRouter.ts). Read while a file loads, they either
// throw RoutingNotReadyError (and the failed import sticks until a restart) or
// keep the first visitor's database for every organization after it.
const ROOT = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    return e.isDirectory() ? sources(full) : /\.tsx?$/.test(e.name) ? [full] : [];
  });
}

function importTimeAccess(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isTypeNode(node)) return;
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && ts.isIdentifier(node.expression) && ['db', 'sequelize'].includes(node.expression.text)) {
      found.push(`${relative(ROOT, file)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('no database access while a file loads', () => {
  it('the check finds it', () => {
    expect(importTimeAccess('x.ts', "const a = { model: db.User };\nconst b = { get model() { return db.User; } };\nconst c = () => db.User;")).toHaveLength(1);
  });

  it('nowhere in lib or app — use `get model() { return db.X; }` or a function', () => {
    const offenders = ['lib', 'app']
      .flatMap((d) => sources(join(ROOT, d)))
      .map((f) => [f, readFileSync(f, 'utf8')] as const)
      .filter(([, s]) => /\/db['"]/.test(s))
      .flatMap(([f, s]) => importTimeAccess(f, s));
    expect(offenders).toEqual([]);
  });
});

describe('Sequelize with a getter include', () => {
  it('reads the model on every query, and builds the join', async () => {
    const sequelize = new Sequelize('postgres://u:p@localhost/x', { logging: false });
    const User = sequelize.define('User', { username: DataTypes.STRING });
    const Item = sequelize.define('Item', { name: DataTypes.STRING });
    Item.belongsTo(User, { as: 'creator', foreignKey: 'created_by' });
    const sql: string[] = [];
    sequelize.query = (async (q: string | { query: string }) => { sql.push(typeof q === 'string' ? q : q.query); return []; }) as never;
    let reads = 0;
    const include = { get model() { reads++; return User; }, as: 'creator', attributes: ['id', 'username'] };
    await Item.findAll({ include: [include] });
    const first = reads;
    await Item.findAll({ include: [include] });
    expect(sql[0]).toContain('LEFT OUTER JOIN "Users" AS "creator"');
    expect(sql[1]).toBe(sql[0]);
    expect(first).toBeGreaterThan(0);
    expect(reads).toBeGreaterThan(first);
  });
});
