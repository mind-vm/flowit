/*
 * Flowit-Demo-Shell: Theme-Umschalter Light/Dark/System und optionales Tabler-CSS.
 * Im <head> synchron laden (setzt data-bs-theme vor dem ersten Paint):
 *   <script src="/examples/shared/shell.js"></script>
 * Umschalter: ein Element mit [data-flowit-theme-switch] im Body, shell.js fuellt es.
 * Tabler: wird per document.write eingebunden, ausser bei ?tabler=0.
 */
(() => {
  const KEY = 'flowit-theme';
  const TABLER = 'https://cdn.jsdelivr.net/npm/@tabler/core@1.8.2/dist/css/tabler.min.css';
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  const media = matchMedia('(prefers-color-scheme: dark)');

  const read = () => {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch {
      return 'system';
    }
  };

  const apply = (choice) => {
    const theme = choice === 'system' ? (media.matches ? 'dark' : 'light') : choice;
    root.setAttribute('data-bs-theme', theme);
    root.setAttribute('data-flowit-choice', choice);
    for (const b of document.querySelectorAll('[data-flowit-theme-switch] button')) {
      b.setAttribute('aria-pressed', String(b.dataset.choice === choice));
      b.classList.toggle('active', b.dataset.choice === choice);
    }
  };

  const set = (choice) => {
    try {
      if (choice === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, choice);
    } catch {
      /* Speicher gesperrt: Wahl gilt nur fuer diese Seite */
    }
    apply(choice);
  };

  if (params.get('tabler') !== '0') {
    document.write(`<link rel="stylesheet" href="${TABLER}" data-flowit-tabler />`);
  } else {
    root.setAttribute('data-flowit-no-tabler', '');
  }
  apply(read());
  media.addEventListener('change', () => read() === 'system' && apply('system'));

  document.addEventListener('DOMContentLoaded', () => {
    for (const host of document.querySelectorAll('[data-flowit-theme-switch]')) {
      host.setAttribute('role', 'group');
      host.setAttribute('aria-label', 'Farbschema');
      host.classList.add('flowit-demo-switch');
      for (const [choice, label] of [
        ['light', 'Light'],
        ['dark', 'Dark'],
        ['system', 'System'],
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.choice = choice;
        b.textContent = label;
        b.addEventListener('click', () => set(choice));
        host.append(b);
      }
    }
    apply(read());
  });

  window.FlowitShell = { setTheme: set };
})();
