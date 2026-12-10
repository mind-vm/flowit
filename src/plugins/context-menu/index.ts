/**
 * Plugin `contextMenu` (P14): Kontextmenue auf das `contextmenu`-Event des Flows.
 *
 * Das Menue ist Tabler-`dropdown-menu`-Markup (per DOM-API), liegt in `layers.ui` und oeffnet an der
 * Zeigerposition (an den Editor-Rand geklemmt). Eintraege liefert ein Callback je Ziel (Node, Edge, Pane).
 * Tastatur: Pfeile, Home/End, Enter/Leertaste, Escape. Schliesst bei Klick ausserhalb, Pan/Zoom und Tab.
 */

import { translator } from '../../i18n.ts';
import { deleteSelection } from '../../interaction/keyboard.ts';
import { h, svg } from '../../render/dom.ts';
import type { Flow, FlowContext, FlowPlugin, XY } from '../../types.ts';
import type { ClipboardPlugin } from '../clipboard/index.ts';

const TEXTS = {
  en: {
    'menu.label': 'Context menu',
    'menu.copy': 'Copy',
    'menu.cut': 'Cut',
    'menu.paste': 'Paste',
    'menu.duplicate': 'Duplicate',
    'menu.delete': 'Delete',
    'menu.selectAll': 'Select all',
    'menu.fitView': 'Fit view',
    'menu.layout': 'Arrange',
    'menu.layoutSelection': 'Arrange selection',
  },
  de: {
    'menu.label': 'Kontextmenü',
    'menu.copy': 'Kopieren',
    'menu.cut': 'Ausschneiden',
    'menu.paste': 'Einfügen',
    'menu.duplicate': 'Duplizieren',
    'menu.delete': 'Löschen',
    'menu.selectAll': 'Alles auswählen',
    'menu.fitView': 'Alles einpassen',
    'menu.layout': 'Anordnen',
    'menu.layoutSelection': 'Auswahl anordnen',
  },
};

export type ContextMenuIcon = 'copy' | 'cut' | 'paste' | 'duplicate' | 'trash' | 'edit';

export interface ContextMenuItem {
  /** Sichtbarer Text. */
  label: string;
  /** Wird beim Waehlen aufgerufen; das Menue schliesst danach. */
  onSelect?: () => void;
  /** Tabler-artiges Icon (eingebaut) oder ein eigenes SVG-Element. */
  icon?: ContextMenuIcon | SVGElement;
  /** Anzeige eines Tastaturkuerzels, z. B. `Strg+C`. */
  shortcut?: string;
  disabled?: boolean;
  /** Rote Darstellung (Loeschen). */
  danger?: boolean;
  /** Trennlinie vor diesem Eintrag. */
  separatorBefore?: boolean;
}

/** Wo und worauf das Menue geoeffnet wird. */
export interface ContextMenuInfo {
  target: 'node' | 'edge' | 'pane';
  /** Node- bzw. Edge-ID; bei `pane` nicht gesetzt. */
  id?: string;
  /** Position in Flow-Koordinaten. */
  position: XY;
  flow: Flow;
}

export interface ContextMenuOptions {
  /**
   * Eintraege je Ziel; leere Liste oder `undefined` = kein Menue (natives Menue bleibt dann erhalten).
   * Ohne Angabe gelten die eingebauten Standard-Eintraege (Loeschen, Alles auswaehlen, Einpassen und mit
   * `clipboard` Kopieren/Ausschneiden/Einfuegen/Duplizieren).
   */
  items?: (info: ContextMenuInfo) => ContextMenuItem[] | undefined;
  /** Clipboard-Plugin fuer die Standard-Eintraege Kopieren, Ausschneiden, Einfuegen, Duplizieren. */
  clipboard?: ClipboardPlugin;
  /** Rechtsklick selektiert das getroffene Element, falls es nicht selektiert ist. Default `true`. */
  selectOnOpen?: boolean;
}

export interface ContextMenuPlugin extends FlowPlugin {
  /** Schliesst ein offenes Menue. */
  close(): void;
}

/** Tabler-Icons-artige Pfade (24x24, Strich 2, keine Fuellung). */
const ICONS: Record<ContextMenuIcon, string[]> = {
  copy: [
    'M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z',
    'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1',
  ],
  cut: [
    'M7 17m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M17 17m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M9.15 14.85l8.85 -10.85',
    'M6 4l8.85 10.85',
  ],
  paste: [
    'M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2',
    'M9 3m0 2a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v0a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z',
  ],
  duplicate: [
    'M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z',
    'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1',
    'M11 14h6',
    'M14 11v6',
  ],
  trash: [
    'M4 7l16 0',
    'M10 11l0 6',
    'M14 11l0 6',
    'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12',
    'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3',
  ],
  edit: [
    'M7 7h-1a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-1',
    'M20.385 6.585a2.1 2.1 0 0 0 -2.97 -2.97l-8.415 8.385v3h3l8.385 -8.415z',
    'M16 5l3 3',
  ],
};

function icon(i: ContextMenuItem['icon']): SVGElement | null {
  if (!i) return null;
  if (typeof i !== 'string') return i;
  return svg(
    'svg',
    {
      class: 'flowit-menu-icon',
      viewBox: '0 0 24 24',
      width: 16,
      height: 16,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    ...ICONS[i].map((d) => svg('path', { d })),
  );
}

/** Standard-Eintraege je Ziel (ohne eigenes `items`). */
function standardItems(
  info: ContextMenuInfo,
  ctx: FlowContext,
  t: ReturnType<typeof translator>,
  clip?: ClipboardPlugin,
): ContextMenuItem[] {
  const ro = ctx.store.readonly.peek();
  const del: ContextMenuItem = {
    label: t('menu.delete'),
    icon: 'trash',
    danger: true,
    disabled: ro,
    onSelect: () => void deleteSelection(ctx),
  };
  if (info.target === 'edge') return [del];
  if (info.target === 'node') {
    const items: ContextMenuItem[] = [];
    if (clip) {
      items.push(
        { label: t('menu.copy'), icon: 'copy', onSelect: () => void clip.copy() },
        { label: t('menu.cut'), icon: 'cut', disabled: ro, onSelect: () => void clip.cut() },
        {
          label: t('menu.duplicate'),
          icon: 'duplicate',
          disabled: ro,
          onSelect: () => void clip.duplicate(),
        },
      );
    }
    // Auto-Layout der Auswahl (Plugin `layout`), ab zwei selektierten Nodes.
    if (info.flow.layout && info.flow.getSelection().nodes.length > 1) {
      items.push({
        label: t('menu.layoutSelection'),
        disabled: ro,
        separatorBefore: items.length > 0,
        onSelect: () => void info.flow.layout?.({ selectionOnly: true }),
      });
    }
    return [...items, { ...del, separatorBefore: items.length > 0 }];
  }
  const items: ContextMenuItem[] = [];
  if (clip) {
    items.push({
      label: t('menu.paste'),
      icon: 'paste',
      disabled: ro,
      onSelect: () => void clip.paste(info.position),
    });
  }
  items.push(
    {
      label: t('menu.selectAll'),
      separatorBefore: items.length > 0,
      onSelect: () =>
        info.flow.setSelection({
          nodes: info.flow.getNodes().map((n) => n.id),
          edges: info.flow.getEdges().map((e) => e.id),
        }),
    },
    { label: t('menu.fitView'), onSelect: () => info.flow.fitView() },
  );
  if (info.flow.layout) {
    items.push({
      label: t('menu.layout'),
      shortcut: 'Ctrl+Shift+L',
      disabled: ro,
      onSelect: () => void info.flow.layout?.(),
    });
  }
  return items;
}

/** Erzeugt das Kontextmenue-Plugin. */
export function contextMenu(options: ContextMenuOptions = {}): ContextMenuPlugin {
  let closeFn: () => void = () => {};

  const api: ContextMenuPlugin = {
    name: 'context-menu',
    close: () => closeFn(),
    install(flow, ctx) {
      const root = ctx.layers.root;
      const t = translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages });
      let menu: HTMLElement | null = null;
      let offDoc: (() => void) | null = null;

      const close = (refocus = false) => {
        if (!menu) return;
        menu.remove();
        menu = null;
        offDoc?.();
        offDoc = null;
        if (refocus) root.focus({ preventScroll: true });
      };
      closeFn = () => close();

      const open = (items: ContextMenuItem[], clientX: number, clientY: number) => {
        close();
        const el = h('div', {
          class: 'dropdown-menu show flowit-context-menu nodrag nopan nowheel',
          role: 'menu',
          'aria-label': t('menu.label'),
        });
        const buttons: HTMLButtonElement[] = [];
        for (const it of items) {
          if (it.separatorBefore && buttons.length > 0)
            el.append(h('div', { class: 'dropdown-divider', role: 'separator' }));
          const b = h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              class: `dropdown-item flowit-menu-item${it.danger ? ' is-danger text-danger' : ''}`,
              tabindex: -1,
              disabled: it.disabled,
            },
            icon(it.icon) ?? h('span', { class: 'flowit-menu-icon' }),
            h('span', { class: 'flowit-menu-label' }, it.label),
            it.shortcut ? h('span', { class: 'flowit-menu-shortcut' }, it.shortcut) : null,
          );
          b.addEventListener('click', () => {
            close(true);
            it.onSelect?.();
          });
          buttons.push(b);
          el.append(b);
        }
        // Erst unsichtbar einhaengen, um die Groesse zu messen, dann an den Rand klemmen.
        el.style.visibility = 'hidden';
        ctx.layers.ui.append(el);
        const rr = root.getBoundingClientRect();
        const w = el.offsetWidth;
        const hgt = el.offsetHeight;
        const x = Math.max(4, Math.min(clientX - rr.left, rr.width - w - 4));
        const y = Math.max(4, Math.min(clientY - rr.top, rr.height - hgt - 4));
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        el.style.visibility = '';
        menu = el;

        const enabled = () => buttons.filter((b) => !b.disabled);
        const focusAt = (i: number) => {
          const list = enabled();
          if (list.length) list[(i + list.length) % list.length]?.focus({ preventScroll: true });
        };
        el.addEventListener('keydown', (e) => {
          const list = enabled();
          const cur = list.indexOf(document.activeElement as HTMLButtonElement);
          let handled = true;
          if (e.key === 'ArrowDown') focusAt(cur + 1);
          else if (e.key === 'ArrowUp') focusAt(cur < 0 ? -1 : cur - 1);
          else if (e.key === 'Home') focusAt(0);
          else if (e.key === 'End') focusAt(-1);
          else if (e.key === 'Escape') close(true);
          else if (e.key === 'Tab') close(true);
          else handled = false; // Enter/Leertaste loesen den nativen Button-Klick aus
          if (handled) e.preventDefault();
          // Nichts an die Keymap des Editors weiterreichen (z. B. Escape = Selektion leeren).
          e.stopPropagation();
        });

        const onDown = (e: Event) => {
          if (menu && !menu.contains(e.target as Node)) close();
        };
        const offs = [flow.on('viewportchange', () => close())];
        document.addEventListener('pointerdown', onDown, true);
        window.addEventListener('blur', onBlur);
        function onBlur() {
          close();
        }
        offDoc = () => {
          document.removeEventListener('pointerdown', onDown, true);
          window.removeEventListener('blur', onBlur);
          for (const off of offs) off();
        };
        focusAt(0);
      };

      const off = flow.on('contextmenu', ({ target, id, position, event }) => {
        const info: ContextMenuInfo = { target, id, position, flow };
        const items = options.items
          ? options.items(info)
          : standardItems(info, ctx, t, options.clipboard);
        if (!items || items.length === 0) {
          close();
          return;
        }
        event.preventDefault();
        if (options.selectOnOpen !== false && id) {
          const sel = flow.getSelection();
          if (target === 'node' && !sel.nodes.includes(id)) flow.setSelection({ nodes: [id] });
          else if (target === 'edge' && !sel.edges.includes(id)) flow.setSelection({ edges: [id] });
        }
        open(items, event.clientX, event.clientY);
      });

      return () => {
        off();
        close();
        closeFn = () => {};
      };
    },
  };
  return api;
}
