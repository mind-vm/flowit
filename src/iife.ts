/** Eintrag fuer `window.Flowit` (IIFE). Der Build ergaenzt `Flowit.plugins.*` automatisch. */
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

// P31: Format-Werkzeuge auch direkt unter `window.Flowit` (Plugin-Code, nicht im Core-Budget).
export {
  createGraph,
  graph,
  layoutGraph,
  layoutLayered,
  validate,
} from './plugins/format/index.ts';
