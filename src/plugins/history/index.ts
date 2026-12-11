/**
 * Plugin `history` (P17): Undo/Redo auf Basis der Changes (Mod+Z, Mod+Shift+Z, Mod+Y).
 *
 * Aufgenommen werden nicht-transiente ChangeSets mit `origin` `user` oder `api`. Was das Plugin selbst anwendet
 * (`origin: 'history'`) und Aenderungen von aussen (`remote`) werden nicht aufgezeichnet. `fromJSON` leert den
 * Stapel. Ein Schritt = ein ChangeSet (Drag, Resize, Connect mit replaceOnMax, Loeschen mit Kaskade, Paste).
 */

import { translator } from '../../i18n.ts';
import type { FlowChange, FlowContext, FlowPlugin } from '../../types.ts';
import { createHistoryStack, type HistorySnapshot } from './stack.ts';

export { createHistoryStack, type HistorySnapshot, mergeChanges } from './stack.ts';

const TEXTS = {
  en: { 'history.undo': 'Undone', 'history.redo': 'Redone' },
  de: { 'history.undo': 'Rückgängig', 'history.redo': 'Wiederholt' },
};

export interface HistoryOptions {
  /** Maximale Zahl Undo-Schritte. Default `100`. */
  maxSize?: number;
  /** Zusammenfassen schneller Aenderungen desselben Feldes (`data`) innerhalb dieser ms. Default `500`, `0` = aus. */
  mergeMs?: number;
  /** Wird bei jeder Aenderung von `canUndo`/`canRedo` aufgerufen (fuer Buttons). */
  onChange?: (state: HistoryState) => void;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface HistoryPlugin extends FlowPlugin {
  canUndo(): boolean;
  canRedo(): boolean;
  /** Macht den letzten Schritt rueckgaengig; `false`, wenn nichts zu tun ist. */
  undo(): boolean;
  redo(): boolean;
  clear(): void;
  /** Kopie des Undo-/Redo-Stands (z. B. je Ebene im Plugin `subflows`, das nach `fromJSON` `restore` ruft). */
  snapshot(): HistorySnapshot;
  /** Setzt den Stand aus `snapshot()` wieder ein (nach `fromJSON` desselben Dokuments). */
  restore(s: HistorySnapshot): void;
  /** Hoert auf Aenderungen von `canUndo`/`canRedo`; liefert die Abmeldung. */
  subscribe(cb: (state: HistoryState) => void): () => void;
}

/** Erzeugt das History-Plugin. */
export function history(options: HistoryOptions = {}): HistoryPlugin {
  const stack = createHistoryStack({
    maxSize: options.maxSize ?? 100,
    mergeMs: options.mergeMs ?? 500,
  });
  const listeners = new Set<(s: HistoryState) => void>();
  if (options.onChange) listeners.add(options.onChange);
  let ctx: FlowContext | null = null;
  let t = translator(TEXTS);
  let last = '';

  const notify = (force = false) => {
    const s: HistoryState = { canUndo: stack.canUndo(), canRedo: stack.canRedo() };
    const key = `${s.canUndo}${s.canRedo}`;
    if (!force && key === last) return;
    last = key;
    for (const l of [...listeners]) l(s);
  };

  const step = (changes: FlowChange[] | null, text: string): boolean => {
    if (!changes || !ctx) return false;
    ctx.flow.applyChanges(changes, 'history');
    ctx.announce(text);
    notify();
    return true;
  };

  const api: HistoryPlugin = {
    name: 'history',
    canUndo: () => stack.canUndo(),
    canRedo: () => stack.canRedo(),
    undo: () => !!ctx && !ctx.store.readonly.peek() && step(stack.undo(), t('history.undo')),
    redo: () => !!ctx && !ctx.store.readonly.peek() && step(stack.redo(), t('history.redo')),
    clear() {
      stack.clear();
      notify();
    },
    snapshot: () => stack.snapshot(),
    restore(s) {
      stack.restore(s);
      notify();
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    install(flow, c) {
      ctx = c;
      t = translator(TEXTS, { locale: c.locale, messages: c.options.messages });
      let loading = false;
      const off = flow.on('changes', (set) => {
        if (loading || set.transient || set.origin === 'history' || set.origin === 'remote') return;
        stack.push(set.changes);
        notify();
      });
      // fromJSON ersetzt das ganze Dokument: den Austausch nicht aufnehmen, Stapel leeren.
      const orig = flow.fromJSON;
      const wrapped: typeof flow.fromJSON = (json) => {
        loading = true;
        try {
          orig.call(flow, json);
        } finally {
          loading = false;
        }
        stack.clear();
        notify();
      };
      flow.fromJSON = wrapped;
      const offs = [
        c.keymap.register('Mod+z', () => api.undo()),
        c.keymap.register('Mod+Shift+z', () => api.redo()),
        c.keymap.register('Mod+y', () => api.redo()),
      ];
      notify(true);
      return () => {
        off();
        for (const o of offs) o();
        if (flow.fromJSON === wrapped) flow.fromJSON = orig;
        stack.clear();
        ctx = null;
      };
    },
  };
  return api;
}
