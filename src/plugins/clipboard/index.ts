/**
 * Plugin `clipboard` (P14): Kopieren, Ausschneiden, Einfuegen, Duplizieren (Mod+C/X/V/D).
 *
 * Die Selektion landet als JSON-Fragment (nur Edges zwischen kopierten Nodes) im System-Clipboard
 * (`navigator.clipboard`) und zusaetzlich im Speicher; ohne Clipboard-Rechte dient der Speicher als Fallback.
 * Beim Einfuegen erhalten Nodes und Edges neue IDs; fremder Text wird ignoriert.
 * Einfuegen laeuft als ein ChangeSet (`origin: 'user'`).
 */

import { translator } from '../../i18n.ts';
import { createId } from '../../ids.ts';
import type { FlowChange, FlowContext, FlowPlugin, XY } from '../../types.ts';
import {
  createFragment,
  type FlowFragment,
  fragmentOrigin,
  instantiateFragment,
  parseFragment,
} from './fragment.ts';

export type { FlowFragment } from './fragment.ts';
export { createFragment, instantiateFragment, parseFragment } from './fragment.ts';

const TEXTS = {
  en: {
    'clipboard.pasted': '{n} item pasted|{n} items pasted',
    'clipboard.copied': '{n} item copied|{n} items copied',
  },
  de: {
    'clipboard.pasted': '{n} Element eingefügt|{n} Elemente eingefügt',
    'clipboard.copied': '{n} Element kopiert|{n} Elemente kopiert',
  },
};

export interface ClipboardOptions {
  /** Versatz in Flow-Pixeln je Einfuegen/Duplizieren, wenn keine Pointer-Position gilt. Default `24`. */
  offset?: number;
  /** Einfuegen an der Pointer-Position (links oben des Fragments), solange der Pointer im Editor war. Default `true`. */
  pasteAtPointer?: boolean;
  /** ID-Generator; Default `FlowOptions.generateId`, sonst `crypto.randomUUID()`. */
  generateId?: () => string;
}

export interface ClipboardPlugin extends FlowPlugin {
  /** Kopiert die Selektion. Rueckgabe `false`, wenn nichts selektiert ist. */
  copy(): Promise<boolean>;
  /** Kopiert und entfernt die (loeschbare) Selektion. */
  cut(): Promise<boolean>;
  /** Fuegt das Clipboard ein; `at` = Flow-Position fuer die linke obere Ecke. */
  paste(at?: XY): Promise<boolean>;
  /** Dupliziert die Selektion mit Versatz, ohne das Clipboard zu beruehren. */
  duplicate(): boolean;
  /** Ob ein Fragment im Speicher liegt (das System-Clipboard kann trotzdem anderen Inhalt haben). */
  hasContent(): boolean;
}

/** Erzeugt das Clipboard-Plugin. */
export function clipboard(options: ClipboardOptions = {}): ClipboardPlugin {
  const step = options.offset ?? 24;
  let ctx: FlowContext | null = null;
  let memory: FlowFragment | null = null;
  let writeOk = true;
  let pointer: XY | null = null;
  /** Wie oft an derselben Stelle (bzw. ohne Pointer) eingefuegt wurde: kumulierender Versatz. */
  let pastes = 0;
  let lastPasteAt: string | null = null;

  const newId = () => (options.generateId ?? ctx?.options.generateId ?? createId)();
  let t = translator(TEXTS);

  const selectedFragment = (): FlowFragment | null => {
    if (!ctx) return null;
    const { flow, store } = ctx;
    const nodes = flow.getNodes().filter((n) => store.nodes.get(n.id)?.selected.peek());
    if (nodes.length === 0) return null;
    return createFragment(nodes, flow.getEdges());
  };

  const insert = (f: FlowFragment, delta: XY): void => {
    if (!ctx) return;
    const { flow } = ctx;
    const { nodes, edges } = instantiateFragment(f, delta, newId);
    const changes: FlowChange[] = [
      ...nodes.map((node): FlowChange => ({ type: 'node.add', node })),
      ...edges.map((edge): FlowChange => ({ type: 'edge.add', edge })),
    ];
    flow.applyChanges(changes, 'user');
    // Nur selektieren, was der Store tatsaechlich angelegt hat (filterChanges kann Veto einlegen).
    const nodeIds = nodes.filter((n) => flow.getNode(n.id)).map((n) => n.id);
    flow.setSelection({
      nodes: nodeIds,
      edges: edges.filter((e) => flow.getEdge(e.id)).map((e) => e.id),
    });
    ctx.announce(t('clipboard.pasted', { n: nodeIds.length }));
  };

  const readSystem = async (): Promise<string | null> => {
    try {
      return (await navigator.clipboard.readText()) ?? '';
    } catch {
      return null;
    }
  };

  const api: ClipboardPlugin = {
    name: 'clipboard',

    hasContent: () => memory !== null,

    async copy() {
      const f = selectedFragment();
      if (!f || !ctx) return false;
      memory = f;
      pastes = 0;
      lastPasteAt = null;
      try {
        await navigator.clipboard.writeText(JSON.stringify(f));
        writeOk = true;
      } catch {
        writeOk = false;
      }
      ctx?.announce(t('clipboard.copied', { n: f.nodes.length }));
      return true;
    },

    async cut() {
      if (!ctx || ctx.store.readonly.peek()) return false;
      const { flow, store } = ctx;
      const doomed = flow
        .getNodes()
        .filter((n) => store.nodes.get(n.id)?.selected.peek() && n.deletable !== false)
        .map((n) => n.id);
      if (!(await api.copy())) return false;
      flow.removeNodes(doomed);
      return true;
    },

    async paste(at) {
      if (!ctx || ctx.store.readonly.peek()) return false;
      const text = await readSystem();
      // Lesen verweigert oder Schreiben scheiterte (System-Clipboard nicht von uns): Speicher als Fallback.
      const f =
        text !== null && writeOk
          ? parseFragment(text)
          : ((text !== null ? parseFragment(text) : null) ?? memory);
      if (!f || !ctx) return false;
      const anchor = at ?? (options.pasteAtPointer === false ? null : pointer);
      const base = fragmentOrigin(f);
      let delta: XY;
      if (anchor) {
        // Wiederholtes Einfuegen an derselben Stelle versetzen, damit Kopien nicht exakt aufeinander liegen.
        const key = `${Math.round(anchor.x)}:${Math.round(anchor.y)}`;
        pastes = key === lastPasteAt ? pastes + 1 : 0;
        lastPasteAt = key;
        delta = { x: anchor.x - base.x + pastes * step, y: anchor.y - base.y + pastes * step };
      } else {
        lastPasteAt = null;
        pastes += 1;
        delta = { x: pastes * step, y: pastes * step };
      }
      insert(f, delta);
      return true;
    },

    duplicate() {
      if (!ctx || ctx.store.readonly.peek()) return false;
      const f = selectedFragment();
      if (!f) return false;
      insert(f, { x: step, y: step });
      return true;
    },

    install(_flow, c) {
      ctx = c;
      t = translator(TEXTS, { locale: c.locale, messages: c.options.messages });
      const root = c.layers.root;
      const track = (e: PointerEvent) => {
        if (e.pointerType === 'touch') return;
        const r = root.getBoundingClientRect();
        pointer = c.flow.screenToFlow({ x: e.clientX - r.left, y: e.clientY - r.top });
      };
      const leave = () => {
        pointer = null;
      };
      root.addEventListener('pointermove', track);
      root.addEventListener('pointerleave', leave);

      const offs = [
        c.keymap.register('Mod+c', () => {
          if (!selectedFragment()) return false;
          void api.copy();
          return true;
        }),
        c.keymap.register('Mod+x', () => {
          if (c.store.readonly.peek() || !selectedFragment()) return false;
          void api.cut();
          return true;
        }),
        c.keymap.register('Mod+v', () => {
          if (c.store.readonly.peek()) return false;
          void api.paste();
          return true;
        }),
        c.keymap.register('Mod+d', () => api.duplicate()),
      ];
      return () => {
        for (const off of offs) off();
        root.removeEventListener('pointermove', track);
        root.removeEventListener('pointerleave', leave);
        ctx = null;
        memory = null;
      };
    },
  };
  return api;
}
