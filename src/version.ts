/** Wird vom Build (`scripts/build.mjs`) aus `package.json` eingesetzt. */
declare const __FLOWIT_VERSION__: string | undefined;

/** Version der Bibliothek (SemVer). */
export const version: string =
  typeof __FLOWIT_VERSION__ === 'string' ? __FLOWIT_VERSION__ : '0.0.0-dev';
