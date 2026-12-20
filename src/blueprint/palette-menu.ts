/**
 * Blueprint-Palette (Such-/Erstellmenue, FL-40): Pin ins Leere ziehen oder Leertaste oeffnet ein Menue mit
 * Suchfeld; die Auswahl legt den Node an und verbindet ihn (ein ChangeSet, ein Undo-Schritt).
 *
 * Reconnect ins Leere (P39, `reconnectToEmpty: 'palette'`) oeffnet dasselbe Menue am festen Ende der Edge; die Auswahl
 * legt den Node an und haengt das gezogene Ende per `edge.update` an ihn (ein ChangeSet, die Edge behaelt ihre ID).
 *
 * Markup ist Tabler-`dropdown-menu` per DOM-API in `layers.ui`. Tastatur wie bei einer Combobox: der Fokus bleibt im
 * Suchfeld, Pfeile bewegen die Markierung, Enter waehlt, Escape schliesst.
 */

import type { Translate } from '../i18n.ts';
import { type Tables, translator } from '../i18n.ts';
import { createId } from '../ids.ts';
import { h } from '../render/dom.ts';
import type {
  BlueprintNodeData,
  BlueprintOptions,
  BlueprintTemplate,
  FlowChange,
  FlowContext,
  HandleRef,
  XY,
} from '../types.ts';
import { blueprintHandles } from './node.ts';
import {
  filterTemplates,
  type PaletteFrom,
  type PaletteHit,
  type PlaceMetrics,
  placeNode,
} from './palette.ts';
import { createPinRegistry, pinColor, pinLabel } from './pinTypes.ts';
import { REROUTE_IN, REROUTE_OUT, REROUTE_SIZE, REROUTE_TYPE } from './reroute.ts';

const TEXTS: Tables = {
  en: {
    'palette.label': 'Add node',
    'palette.reroute': 'Reroute',
    'palette.rerouteLabel': 'Reroute ({type})',
    'palette.search': 'Search nodes…',
    'palette.empty': 'No matching nodes',
    'palette.more': '… more, refine the search',
    'palette.convert': 'converts {a} → {b}',
    'palette.added': 'Node “{title}” added and connected',
    'palette.addedOnly': 'Node “{title}” added',
  },
  de: {
    'palette.label': 'Node hinzufügen',
    'palette.reroute': 'Umleitung',
    'palette.rerouteLabel': 'Umleitung ({type})',
    'palette.search': 'Nodes suchen…',
    'palette.empty': 'Keine passenden Nodes',
    'palette.more': '… weitere, Suche eingrenzen',
    'palette.convert': 'wandelt {a} → {b} um',
    'palette.added': 'Node „{title}“ angelegt und verbunden',
    'palette.addedOnly': 'Node „{title}“ angelegt',
  },
};

const MAX_HITS = 50;

/** Cleanup-Funktion mit `open`, damit `blueprint()` `openPalette` am Plugin-Objekt anbieten kann. */
/** Umzuhaengendes Ende einer Edge (Reconnect ins Leere, P39). */
interface Regrab {
  id: string;
  end: 'source' | 'target';
}

export interface PaletteInstall {
  (): void;
  open(at: XY, from?: HandleRef): void;
}

export function installPalette(
  ctx: FlowContext,
  options: BlueprintOptions,
  _tr: Translate,
): PaletteInstall {
  const templates = options.palette ?? [];
  const noop = Object.assign(() => {}, { open: () => {} }) as PaletteInstall;
  if (templates.length === 0) return noop;

  const { flow, store, layers } = ctx;
  const root = layers.root;
  const t = translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages });
  const reg = createPinRegistry(options.pinTypes);

  const rerouteTemplate = (dataType: string): BlueprintTemplate => ({
    id: 'bp-reroute',
    title: t('palette.reroute'),
    keywords: ['reroute', 'umleitung', 'knoten', 'redirect'],
    type: REROUTE_TYPE,
    data: {
      title: '',
      // `label` ist Screenreader-Beschriftung des Cores (wie in reroute.ts), kein Feld von BlueprintNodeData.
      ...{ label: t('palette.rerouteLabel', { type: pinLabel(reg, dataType) }) },
      pins: [
        { id: REROUTE_IN, kind: 'target', side: 'left', dataType },
        { id: REROUTE_OUT, kind: 'source', side: 'right', dataType },
      ],
    },
  });

  let menu: HTMLElement | null = null;
  let offDoc: (() => void) | null = null;
  let seq = 0;
  let last: { x: number; y: number } | null = null;
  const onMove = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
  };
  root.addEventListener('pointermove', onMove, { passive: true });

  const close = (refocus = false) => {
    if (!menu) return;
    menu.remove();
    menu = null;
    offDoc?.();
    offDoc = null;
    if (refocus) root.focus({ preventScroll: true });
  };

  /** Pin-Typ des Quell-Handles aus den Node-Daten; `undefined` ohne Blueprint-Pin. */
  const fromOf = (ref: HandleRef): PaletteFrom | undefined => {
    const data = flow.getNode(ref.nodeId)?.data as Partial<BlueprintNodeData> | undefined;
    const dataType = Array.isArray(data?.pins)
      ? data.pins.find((p) => p.id === ref.handleId)?.dataType
      : undefined;
    return dataType === undefined ? undefined : { kind: ref.kind, dataType };
  };

  const metrics = (): PlaceMetrics => {
    const cs = getComputedStyle(root);
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const fontSize = Number.parseFloat(cs.fontSize) || 14;
    let c2d: CanvasRenderingContext2D | null = null;
    try {
      c2d = document.createElement('canvas').getContext('2d');
    } catch {
      c2d = null;
    }
    const measure = c2d
      ? (text: string, bold: boolean) => {
          (c2d as CanvasRenderingContext2D).font =
            `${bold ? '600 ' : ''}${fontSize}px ${cs.fontFamily}`;
          return (c2d as CanvasRenderingContext2D).measureText(text).width;
        }
      : undefined;
    return { rem, fontSize, ...(measure ? { measure } : {}) };
  };

  const create = (
    hit: PaletteHit,
    ref: HandleRef | undefined,
    at: XY,
    rc?: Regrab,
    ins?: string,
  ) => {
    const gen = ctx.options.generateId ?? createId;
    const id = gen();
    const tpl = hit.template;
    const isReroute = tpl.type === REROUTE_TYPE;
    // Reroute: Mitte des Kreises am Drop-Punkt (beide Pins liegen dort).
    const position = isReroute
      ? { x: at.x - REROUTE_SIZE / 2, y: at.y - REROUTE_SIZE / 2 }
      : placeNode(tpl, ref ? hit.pinId : '', at, metrics());
    const node = {
      id,
      type: tpl.type ?? 'blueprint',
      position,
      data: structuredClone(tpl.data),
    };
    const changes: FlowChange[] = [{ type: 'node.add', node }];
    let connected = false;
    const old = ins ? flow.getEdge(ins) : undefined;
    if (old && hit.pinId) {
      // Einfuegen auf einer Edge (P69): die Edge endet am neuen Node, eine zweite fuehrt zum alten Ziel.
      changes.push({
        type: 'edge.update',
        id: old.id,
        patch: { target: id, targetHandle: hit.pinId },
        prev: {},
      });
      const want = fromOf({ nodeId: old.target, handleId: old.targetHandle, kind: 'target' });
      const out = (node.data as Partial<BlueprintNodeData>).pins?.find(
        (q) => q.kind === 'source' && q.dataType === want?.dataType,
      );
      if (out)
        changes.push({
          type: 'edge.add',
          edge: {
            id: gen(),
            source: id,
            sourceHandle: out.id,
            target: old.target,
            targetHandle: old.targetHandle,
          },
        });
      connected = true;
    } else if (rc && hit.pinId) {
      // Reconnect: das gezogene Ende kommt an den neuen Node; der Store prueft die Endpunkte (FL-61).
      const prev = flow.getEdge(rc.id);
      if (prev) {
        const patch =
          rc.end === 'target'
            ? { target: id, targetHandle: hit.pinId }
            : { source: id, sourceHandle: hit.pinId };
        changes.push({ type: 'edge.update', id: rc.id, patch, prev: {} });
        connected = true;
      }
    } else if (ref && hit.pinId) {
      const [source, sourceHandle, target, targetHandle] =
        ref.kind === 'source'
          ? [ref.nodeId, ref.handleId, id, hit.pinId]
          : [id, hit.pinId, ref.nodeId, ref.handleId];
      // Belegter Exec-Ausgang bzw. Daten-Eingang: ersetzen wie beim normalen Verbinden.
      const own = flow.getNode(ref.nodeId);
      const def = own
        ? blueprintHandles(own as never).find((d) => d.id === ref.handleId)
        : undefined;
      const replace = (ctx.options as { replaceOnMax?: boolean }).replaceOnMax !== false;
      if (def?.maxConnections !== undefined && replace) {
        const used = flow
          .getEdges()
          .filter((e) =>
            ref.kind === 'source'
              ? e.source === ref.nodeId && e.sourceHandle === ref.handleId
              : e.target === ref.nodeId && e.targetHandle === ref.handleId,
          );
        const over = used.length - def.maxConnections + 1;
        for (const prev of used.slice(0, Math.max(0, over)))
          changes.push({ type: 'edge.remove', id: prev.id, prev });
      }
      changes.push({
        type: 'edge.add',
        edge: { id: gen(), source, sourceHandle, target, targetHandle },
      });
      connected = true;
    }
    flow.applyChanges(changes, 'user');
    if (!flow.getNode(id)) return;
    if (rc) connected = flow.getEdge(rc.id)?.[rc.end] === id;
    flow.setSelection({ nodes: [id] });
    ctx.announce(t(connected ? 'palette.added' : 'palette.addedOnly', { title: tpl.title }));
  };

  /** Oeffnet das Menue an der Flow-Position `at` (Bildschirmposition `px` relativ zum Root). */
  const open = (at: XY, ref?: HandleRef, px?: XY, rc?: Regrab, ins?: string) => {
    close();
    if (store.readonly.peek()) return;
    let from: PaletteFrom | undefined;
    if (ref) {
      from = fromOf(ref);
      if (!from) return; // kein Blueprint-Pin: nicht zustaendig
    }
    // Eingebauter Eintrag „Reroute“: nur beim Ziehen aus einem Pin (der Pin-Typ ist dann bekannt).
    const all0 =
      from && options.reroute !== false
        ? [...templates, rerouteTemplate(from.dataType)]
        : templates;
    const sid = `flowit-palette-${++seq}`;
    const input = h('input', {
      type: 'text',
      class: 'form-control form-control-sm flowit-palette-input',
      role: 'combobox',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: t('palette.search'),
      'aria-label': t('palette.label'),
      'aria-autocomplete': 'list',
      'aria-expanded': 'true',
      'aria-controls': sid,
    }) as HTMLInputElement;
    const list = h('div', { class: 'flowit-palette-list', role: 'listbox', id: sid });
    const el = h(
      'div',
      {
        class: 'dropdown-menu show flowit-palette nodrag nopan nowheel',
        role: 'dialog',
        'aria-label': t('palette.label'),
      },
      h('div', { class: 'flowit-palette-search' }, input),
      list,
    );

    let hits: PaletteHit[] = [];
    let items: HTMLElement[] = [];
    let active = -1;

    const mark = (i: number, scroll = true) => {
      active = i;
      items.forEach((b, k) => {
        const on = k === i;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
        if (on) {
          input.setAttribute('aria-activedescendant', b.id);
          if (scroll) b.scrollIntoView?.({ block: 'nearest' });
        }
      });
      if (i < 0) input.removeAttribute('aria-activedescendant');
    };

    const pick = (hit: PaletteHit) => {
      close(true);
      create(hit, ref, at, rc, ins);
    };

    const render = () => {
      const all = filterTemplates(all0, input.value, from, reg, _tr);
      hits = all.slice(0, MAX_HITS);
      items = [];
      const rows: Node[] = [];
      let cat: string | undefined;
      hits.forEach((hit, i) => {
        const c = hit.template.category ?? '';
        if (c !== cat) {
          cat = c;
          if (c) rows.push(h('h6', { class: 'dropdown-header', role: 'presentation' }, c));
        }
        const dot = h('span', { class: 'flowit-palette-pin', 'aria-hidden': 'true' });
        if (hit.pinType) dot.style.setProperty('--flowit-pin-color', pinColor(reg, hit.pinType));
        const b = h(
          'button',
          {
            type: 'button',
            class: 'dropdown-item flowit-palette-item',
            role: 'option',
            id: `${sid}-${i}`,
            tabindex: -1,
            'aria-selected': 'false',
          },
          dot,
          h('span', { class: 'flowit-palette-title' }, hit.template.title),
          hit.direct || !from
            ? null
            : h(
                'small',
                { class: 'flowit-palette-note text-secondary' },
                t('palette.convert', {
                  a: pinLabel(reg, from.kind === 'source' ? from.dataType : hit.pinType),
                  b: pinLabel(reg, from.kind === 'source' ? hit.pinType : from.dataType),
                }),
              ),
        );
        // Fokus bleibt im Suchfeld.
        b.addEventListener('pointerdown', (e) => e.preventDefault());
        b.addEventListener('pointermove', () => active !== i && mark(i, false));
        b.addEventListener('click', () => pick(hit));
        items.push(b);
        rows.push(b);
      });
      if (all.length > hits.length)
        rows.push(h('div', { class: 'flowit-palette-more text-secondary' }, t('palette.more')));
      if (hits.length === 0)
        rows.push(h('div', { class: 'flowit-palette-empty text-secondary' }, t('palette.empty')));
      list.replaceChildren(...rows);
      mark(hits.length ? 0 : -1, false);
      list.scrollTop = 0;
    };

    input.addEventListener('input', render);
    el.addEventListener('keydown', (e) => {
      let handled = true;
      if (e.key === 'ArrowDown') mark(items.length ? (active + 1) % items.length : -1);
      else if (e.key === 'ArrowUp')
        mark(items.length ? (active <= 0 ? items.length - 1 : active - 1) : -1);
      else if (e.key === 'Enter') {
        const hit = hits[active];
        if (hit) pick(hit);
      } else if (e.key === 'Escape' || e.key === 'Tab') close(true);
      else handled = false;
      if (handled) e.preventDefault();
      e.stopPropagation(); // nichts an die Keymap des Editors (z. B. Leertaste, Escape)
    });

    // Erst unsichtbar einhaengen, messen, dann an den Rand klemmen.
    el.style.visibility = 'hidden';
    layers.ui.append(el);
    render();
    const rr = root.getBoundingClientRect();
    const scr = px ?? flow.flowToScreen(at);
    const w = el.offsetWidth;
    const searchH = (el.firstElementChild as HTMLElement).offsetHeight + 8;
    const minList = 128;
    const x = Math.max(4, Math.min(scr.x, rr.width - w - 4));
    const y = Math.max(4, Math.min(scr.y, rr.height - searchH - minList - 4));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty(
      '--flowit-palette-max-h',
      `${Math.min(288, rr.height - y - searchH - 4)}px`,
    );
    el.style.visibility = '';
    menu = el;

    const onDown = (e: Event) => {
      if (menu && !menu.contains(e.target as Node)) close();
    };
    const offs = [flow.on('viewportchange', () => close())];
    document.addEventListener('pointerdown', onDown, true);
    const onBlur = () => close();
    window.addEventListener('blur', onBlur);
    offDoc = () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
      for (const off of offs) off();
    };
    input.focus({ preventScroll: true });
    // Nach dem Loslassen des Zeigers kann der Editor den Fokus noch zurueckholen.
    requestAnimationFrame(() => {
      if (menu === el && document.activeElement !== input) input.focus({ preventScroll: true });
    });
  };

  const offEnd = flow.on('connectend', ({ connection, from, position, event }) => {
    if (connection || !from || !position || !event) return;
    const under = document.elementFromPoint(event.clientX, event.clientY);
    if (!under || !root.contains(under)) return;
    if (under.closest('.flowit-node, .flowit-handle')) return;
    if (under !== layers.ui && layers.ui.contains(under)) return; // Controls, MiniMap usw.
    const rr = root.getBoundingClientRect();
    open(position, from, { x: event.clientX - rr.left, y: event.clientY - rr.top });
  });

  // Reconnect ins Leere (P39): Menue am Loslass-Punkt, gefiltert nach dem Pin-Typ des festen Endes.
  const offRc = flow.on('reconnectend', ({ edge, end, result }) => {
    if (result !== 'palette') return;
    const rr = root.getBoundingClientRect();
    const p = last
      ? { x: last.x - rr.left, y: last.y - rr.top }
      : { x: rr.width / 2, y: rr.height / 2 };
    const fixed: HandleRef =
      end === 'target'
        ? { nodeId: edge.source, handleId: edge.sourceHandle, kind: 'source' }
        : { nodeId: edge.target, handleId: edge.targetHandle, kind: 'target' };
    open(flow.screenToFlow(p), fixed, p, { id: edge.id, end });
  });

  // Knopf „Schritt einfuegen“ (Plugin edge-actions, P69): Menue am Labelpunkt, gefiltert nach dem Quell-Pin.
  const offIns = flow.on('edgeinsert', ({ edge, position }) => {
    const ref: HandleRef = { nodeId: edge.source, handleId: edge.sourceHandle, kind: 'source' };
    open(position, ref, undefined, undefined, edge.id);
  });

  const offKeys: (() => void)[] = [];
  const key = options.quickAddKey === undefined ? ' ' : options.quickAddKey;
  if (key !== false) {
    offKeys.push(
      ctx.keymap.register(key, (e) => {
        // Nur auf der Flaeche: auf Nodes und Edges gehoert die Taste dem Auswaehlen.
        const target = e.target as Element | null;
        if (target?.closest('.flowit-node, .flowit-edge, .flowit-handle')) return false;
        if (store.readonly.peek()) return false;
        const rr = root.getBoundingClientRect();
        const p =
          last && last.x >= rr.left && last.x <= rr.right && last.y >= rr.top && last.y <= rr.bottom
            ? { x: last.x - rr.left, y: last.y - rr.top }
            : { x: rr.width / 2, y: rr.height / 2 };
        open(flow.screenToFlow(p), undefined, p);
        return true;
      }),
    );
  }

  const cleanup = (() => {
    offEnd();
    offRc();
    offIns();
    for (const off of offKeys) off();
    root.removeEventListener('pointermove', onMove);
    close();
  }) as PaletteInstall;
  cleanup.open = (at, ref) => open(at, ref);
  return cleanup;
}
