/** Eintrag fuer `window.Flowit` (IIFE, alles in einer Datei). Der Build ergaenzt `Flowit.plugins.*` automatisch. */
export * from './iife-core.ts';

// P31: Format-Werkzeuge auch direkt unter `window.Flowit` (Plugin-Code, nicht im Core-Budget).
export {
  createGraph,
  graph,
  layoutGraph,
  layoutLayered,
  layoutNetwork,
  validate,
} from './plugins/format/index.ts';
