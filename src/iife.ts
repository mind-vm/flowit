/** Eintrag fuer `window.Flowit` (IIFE). Der Build ergaenzt `Flowit.plugins.*` automatisch. */
import { defineFlowitEditor } from './wc/flowit-editor.ts';

export * from './index.ts';

/**
 * Die IIFE registriert `<flowit-editor>` beim Laden (FL-07); im ESM ruft man `defineFlowitEditor()` selbst auf.
 * Als Export, damit der Bundler (`sideEffects` im package.json) den Aufruf nicht verwirft.
 */
export const FlowitEditor = defineFlowitEditor();
