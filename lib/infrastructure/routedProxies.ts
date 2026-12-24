// Proxies that look like the model bundle and its Sequelize instance but
// resolve the real one on every property access (docs/enterprise-saas-audit.md
// §4.2). No imports — pure, unit tested with fake bundles.
//
// Methods read from the Sequelize proxy are bound to the instance they came
// from, so a method taken off it (`const q = instance.query`) and passing
// `sequelize.transaction` around still work. Models are returned as-is: a
// model's statics are called as `Model.findAll()`, which binds `this` itself.

interface BundleLike {
  sequelize: object;
  [key: string]: unknown;
}

export function routedProxies<B extends BundleLike>(resolve: () => B): { db: B; sequelize: B['sequelize'] } {
  const db = new Proxy({} as B, {
    get: (_t, prop) => Reflect.get(resolve(), prop),
    has: (_t, prop) => Reflect.has(resolve(), prop),
    ownKeys: () => Reflect.ownKeys(resolve()),
    getOwnPropertyDescriptor: (_t, prop) => {
      const d = Reflect.getOwnPropertyDescriptor(resolve(), prop);
      return d ? { ...d, configurable: true } : undefined;
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false
  });

  const sequelize = new Proxy({} as B['sequelize'], {
    get: (_t, prop) => {
      const target = resolve().sequelize as Record<PropertyKey, unknown>;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' && prop !== 'constructor' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
    has: (_t, prop) => Reflect.has(resolve().sequelize, prop),
    getPrototypeOf: () => Reflect.getPrototypeOf(resolve().sequelize),
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false
  });

  return { db, sequelize };
}
