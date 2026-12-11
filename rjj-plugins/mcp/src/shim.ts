/**
 * Core's script code was written for the app, and a few of its modules read
 * browser storage as they load. In this server there is no browser: give
 * them an empty, in-memory one. Imported first, before any core module.
 */
const memory = new Map<string, string>();
const storage = {
  get length() { return memory.size; },
  key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => { memory.set(k, String(v)); },
  removeItem: (k: string) => { memory.delete(k); },
  clear: () => memory.clear(),
};
const g = globalThis as Record<string, unknown>;
if (!g.localStorage) g.localStorage = storage;
if (!g.sessionStorage) g.sessionStorage = storage;
// A few read `window` for settings (never a page); point it at the globals.
if (!g.window) g.window = g;
for (const fn of ['addEventListener', 'removeEventListener']) if (typeof g[fn] !== 'function') g[fn] = () => {};
if (!g.location) g.location = { origin: 'http://localhost', href: 'http://localhost/', hostname: 'localhost', protocol: 'http:', pathname: '/', search: '', hash: '' };
if (typeof g.dispatchEvent !== 'function') g.dispatchEvent = () => true;
// stdout carries the MCP protocol: anything core logs goes to stderr instead.
if (!process.env.VITEST) {
  const toErr = (...a: unknown[]) => console.error(...a);
  console.log = console.info = console.debug = console.warn = toErr;
}
export {};
