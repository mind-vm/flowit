import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const KEY = 'flowit-theme';
const listeners = new Set<() => void>();

const current = (): Theme =>
  document.documentElement.classList.contains('dark') ? 'dark' : 'light';

/** Setzt das Farbschema: `.dark` fuer shadcn/Tailwind, `data-bs-theme` fuer die Flowit-Fallbacks (FL-97). */
export function setTheme(t: Theme): void {
  const root = document.documentElement;
  root.classList.toggle('dark', t === 'dark');
  root.setAttribute('data-bs-theme', t);
  try {
    localStorage.setItem(KEY, t);
  } catch {
    // Speicher gesperrt: gilt nur fuer diese Seite
  }
  for (const l of listeners) l();
}

export function useTheme(): { theme: Theme; setTheme: (t: Theme) => void } {
  const theme = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    current,
    () => 'light' as const,
  );
  return { theme, setTheme };
}
