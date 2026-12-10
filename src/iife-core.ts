/** Eintrag fuer `window.Flowit` (IIFE) ohne Plugins; gemeinsame Basis von `flowit.iife.js` und `flowit.core.iife.js`. */
import { createPluginLoader } from './loader.ts';
import { defineFlowitEditor, FlowitEditorElement } from './wc/flowit-editor.ts';

export * from './index.ts';

/**
 * Die IIFE registriert `<flowit-editor>` beim Laden (FL-07); im ESM ruft man `defineFlowitEditor()` selbst auf.
 * Die Registrierung laeuft in einer Microtask: Sie folgt auf das Ende des Scripts, also nachdem `window.Flowit`
 * (inkl. `Flowit.plugins`) gesetzt ist. Sonst baut sich ein schon im DOM stehendes Element (Script mit `defer`)
 * noch waehrend der IIFE auf und findet seine Plugins nicht. Als Export, damit der Bundler den Aufruf behaelt.
 */
export const FlowitEditor = FlowitEditorElement;
queueMicrotask(() => defineFlowitEditor());

// --- P37: Plugins nachladen. Das Core-Script merken wir uns jetzt, `currentScript` gibt es nur beim Ausfuehren.
declare const __FLOWIT_INTEGRITY__: Record<string, string>;
const coreScript =
  typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
const settings: { pluginBase?: string } = {};

const pluginBase = (): string => {
  const explicit = settings.pluginBase ?? coreScript?.getAttribute('data-flowit-plugin-base');
  const raw = explicit ?? new URL('plugins/', coreScript?.src || document.baseURI).href;
  const abs = new URL(raw, document.baseURI).href;
  return abs.endsWith('/') ? abs : `${abs}/`;
};

const load = createPluginLoader({
  base: pluginBase,
  nonce: () => coreScript?.nonce || coreScript?.getAttribute('nonce') || undefined,
  integrity: () => __FLOWIT_INTEGRITY__,
  registry: () =>
    (globalThis as { Flowit?: { plugins?: Record<string, unknown> } }).Flowit?.plugins,
});

/** Laedt fehlende Plugins (kebab-case, z. B. `'box-select'`) nach; jede Datei hoechstens einmal. */
export const loadPlugins = (names: string[]): Promise<void> => load(names);

/** `Flowit.config({ pluginBase })`: Verzeichnis-URL der Plugin-Dateien (Default: `plugins/` neben dem Core-Script). */
export const config = (options: { pluginBase?: string }): void => {
  if (options.pluginBase !== undefined) settings.pluginBase = options.pluginBase;
};
