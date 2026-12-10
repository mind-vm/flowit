/**
 * Plugins dynamisch nachladen (P37, FL-50): `Flowit.loadPlugins(['minimap', 'controls'])`.
 *
 * Gilt fuer `flowit.core.iife.js` (und, ohne Wirkung, fuer `flowit.iife.js`, wo alle Plugins schon da sind).
 * Jedes Plugin ist eine eigene Datei `<base>/<name>.iife.js` und meldet sich als `Flowit.plugins.<camelName>` an.
 * CSP: das Script uebernimmt das `nonce` des Core-Skripts; `integrity` (sha384) kommt aus einer beim Build
 * eingebetteten Tabelle, dazu `crossorigin="anonymous"`.
 */

export interface PluginLoaderEnv {
  /** Verzeichnis-URL, in der `<name>.iife.js` liegt (mit abschliessendem `/`). */
  base: () => string;
  nonce?: () => string | undefined;
  /** SRI je Plugin-Name (kebab-case), z. B. `sha384-...`. */
  integrity?: () => Record<string, string>;
  /** Liefert die schon angemeldeten Plugins (`Flowit.plugins`). */
  registry: () => Record<string, unknown> | undefined;
  /** Haengt das Script ins Dokument; Default: `document.head.append`. */
  inject?: (script: HTMLScriptElement) => void;
}

/** `box-select` -> `boxSelect` (Schluessel unter `Flowit.plugins`). */
export const camel = (s: string): string =>
  s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function createPluginLoader(env: PluginLoaderEnv): (names: string[]) => Promise<void> {
  const pending = new Map<string, Promise<void>>();

  const load = (name: string): Promise<void> => {
    const key = camel(name);
    if (env.registry()?.[key]) return Promise.resolve();
    const known = pending.get(name);
    if (known) return known;
    const p = new Promise<void>((resolve, reject) => {
      const fail = (why: string) => {
        pending.delete(name);
        reject(new Error(`[flowit] Plugin "${name}": ${why}`));
      };
      const url = new URL(`${name}.iife.js`, env.base()).href;
      const s = document.createElement('script');
      s.src = url;
      const nonce = env.nonce?.();
      if (nonce) s.nonce = nonce;
      const sri = env.integrity?.()[name];
      if (sri) {
        s.integrity = sri;
        s.crossOrigin = 'anonymous';
      }
      s.addEventListener('load', () => {
        if (env.registry()?.[key]) resolve();
        else fail(`${url} did not register`);
      });
      s.addEventListener('error', () => {
        fail(`${url} failed (network, SRI or CSP)`);
      });
      (env.inject ?? ((el) => document.head.append(el)))(s);
    });
    pending.set(name, p);
    return p;
  };

  return (names) => Promise.all([...new Set(names)].map(load)).then(() => undefined);
}
