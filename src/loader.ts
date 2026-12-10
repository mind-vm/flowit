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

/** `boxSelect` -> `box-select`; kebab-case bleibt unveraendert. */
export const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** `box-select` -> `boxSelect` (Schluessel unter `Flowit.plugins`). */
export const camel = (s: string): string =>
  s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function createPluginLoader(env: PluginLoaderEnv): (names: string[]) => Promise<void> {
  const pending = new Map<string, Promise<void>>();

  const load = (raw: string): Promise<void> => {
    const name = kebab(raw);
    const key = camel(name);
    if (env.registry()?.[key]) return Promise.resolve();
    const known = pending.get(name);
    if (known) return known;
    const p = new Promise<void>((resolve, reject) => {
      const fail = (why: string) => {
        pending.delete(name);
        reject(new Error(`[flowit] Plugin "${name}" konnte nicht geladen werden: ${why}`));
      };
      let url: string;
      try {
        url = new URL(`${name}.iife.js`, env.base()).href;
      } catch {
        return fail(`ungueltige Basis-URL "${env.base()}"`);
      }
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      const nonce = env.nonce?.();
      if (nonce) s.nonce = nonce;
      const sri = env.integrity?.()[name];
      if (sri) {
        s.integrity = sri;
        s.crossOrigin = 'anonymous';
      }
      s.addEventListener('load', () => {
        s.remove();
        if (env.registry()?.[key]) resolve();
        else fail(`${url} hat sich nicht als Flowit.plugins.${key} angemeldet`);
      });
      s.addEventListener('error', () => {
        s.remove();
        fail(`${url} (Netzwerkfehler, falscher Hash oder von der CSP blockiert)`);
      });
      (env.inject ?? ((el) => document.head.append(el)))(s);
    });
    pending.set(name, p);
    return p;
  };

  return async (names) => {
    const unique = [...new Set(names)];
    const results = await Promise.allSettled(unique.map(load));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  };
}
