// The sign-in / permission half of lib/perfTiming.ts, without its Node imports:
// lib/auth.ts is also loaded by proxy.ts. A plain pass-through when timing is off.
export async function authSpan<T>(run: () => Promise<T>): Promise<T> {
  const timing = globalThis.__mxPerf?.getStore();
  if (!timing) return run();
  const start = performance.now();
  try {
    return await run();
  } finally {
    timing.auth.push([start, performance.now()]);
  }
}
