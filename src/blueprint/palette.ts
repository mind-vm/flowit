/**
 * Blueprint-Palette, reine Logik (FL-40): Suche und Filter der Vorlagen sowie Platzierung des neuen Nodes.
 * Keine DOM- oder Store-Abhaengigkeit; das Menue steht in `palette-menu.ts`.
 */

import type { Translate } from '../i18n.ts';
import type { BlueprintPin, BlueprintTemplate, XY } from '../types.ts';
import { checkPins, needsConversion } from './compat.ts';
import { bpT } from './messages.ts';
import type { PinRegistry } from './pinTypes.ts';

/** Quell-Pin, von dem aus gezogen wurde: `kind` des Ausgangs-Handles und sein Pin-Typ. */
export interface PaletteFrom {
  kind: 'source' | 'target';
  dataType: string;
}

/** Treffer: Vorlage mit dem Pin, der verbunden wird. */
export interface PaletteHit {
  template: BlueprintTemplate;
  /** Pin der Vorlage, der mit dem Quell-Pin verbunden wird (ohne `from`: leer). */
  pinId: string;
  pinType: string;
  /** `true`: ohne Konvertierung kompatibel (oder kein Quell-Pin). */
  direct: boolean;
}

/** Kleinschreibung, ohne Akzente (`ä` -> `a`), `ß` -> `ss`. */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').toLowerCase().trim();
}

const pinsOf = (t: BlueprintTemplate): BlueprintPin[] =>
  Array.isArray(t.data?.pins) ? t.data.pins : [];

/** Bester Pin einer Vorlage zum Quell-Pin: direkt kompatible vor Konvertierungen, sonst `null`. */
function bestPin(
  t: BlueprintTemplate,
  from: PaletteFrom,
  reg: PinRegistry,
  tr: Translate,
): { pin: BlueprintPin; direct: boolean } | null {
  let conv: BlueprintPin | null = null;
  const want = from.kind === 'source' ? 'target' : 'source';
  for (const pin of pinsOf(t)) {
    if (pin.kind !== want) continue;
    const [s, d] =
      from.kind === 'source' ? [from.dataType, pin.dataType] : [pin.dataType, from.dataType];
    if (!checkPins(reg, s, d, tr).ok) continue;
    if (!needsConversion(s, d)) return { pin, direct: true };
    conv ??= pin;
  }
  return conv ? { pin: conv, direct: false } : null;
}

/**
 * Filtert die Vorlagen nach Quell-Pin (`checkPins`) und Suchtext (Titel, Kategorie, `keywords`, alle Woerter
 * muessen vorkommen). Reihenfolge: Kategorien nach ihrem besten Treffer (Erstauftreten bei Gleichstand), darin
 * direkt kompatible vor Konvertierungen, Titelanfang vor sonstigen Treffern, sonst Reihenfolge der Vorlagen.
 */
export function filterTemplates(
  templates: BlueprintTemplate[],
  query: string,
  from: PaletteFrom | undefined,
  reg: PinRegistry,
  tr: Translate = bpT,
): PaletteHit[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const scored: { hit: PaletteHit; score: number; cat: string; idx: number }[] = [];
  for (const template of templates) {
    let hit: PaletteHit;
    if (from) {
      const b = bestPin(template, from, reg, tr);
      if (!b) continue;
      hit = { template, pinId: b.pin.id, pinType: b.pin.dataType, direct: b.direct };
    } else {
      hit = { template, pinId: '', pinType: '', direct: true };
    }
    const title = normalize(template.title);
    const hay = [
      title,
      normalize(template.category ?? ''),
      ...(template.keywords ?? []).map(normalize),
    ];
    if (!words.every((w) => hay.some((h) => h.includes(w)))) continue;
    const prefix = words.length === 0 || title.startsWith(words[0] as string);
    scored.push({
      hit,
      score: (hit.direct ? 0 : 2) + (prefix ? 0 : 1),
      cat: template.category ?? '',
      idx: scored.length,
    });
  }
  const best = new Map<string, number>();
  const order = new Map<string, number>();
  for (const s of scored) {
    best.set(s.cat, Math.min(best.get(s.cat) ?? 9, s.score));
    if (!order.has(s.cat)) order.set(s.cat, order.size);
  }
  return scored
    .sort(
      (a, b) =>
        (best.get(a.cat) as number) - (best.get(b.cat) as number) ||
        (order.get(a.cat) as number) - (order.get(b.cat) as number) ||
        a.score - b.score ||
        a.idx - b.idx,
    )
    .map((s) => s.hit);
}

/** Masse der Schrift fuer die Platzierung (Pixel); Defaults entsprechen Tabler (16 px Basis, 14 px Text). */
export interface PlaceMetrics {
  rem?: number;
  fontSize?: number;
  /** Textbreite in Pixeln, fett fuer Titel; ohne Angabe 0,55 em je Zeichen. */
  measure?: (text: string, bold: boolean) => number;
}

/** Geschaetzte Layout-Masse eines Blueprint-Nodes (siehe `blueprint.css`): Breite und Pin-Mittelpunkt. */
export function estimateLayout(
  template: BlueprintTemplate,
  pinId: string,
  m: PlaceMetrics = {},
): { width: number; pin: XY } {
  const rem = m.rem ?? 16;
  const fs = m.fontSize ?? 14;
  const measure = m.measure ?? ((s: string) => s.length * fs * 0.55);
  const d = template.data;
  const pins = pinsOf(template);

  // Kopf: 3 px Rand oben, 0,5 rem Polster, Titel (1,2), optional Untertitel, 1 px Rand unten.
  const head = 3 + rem + 1.2 * fs + (d.subtitle ? 1.2 * 0.75 * rem : 0) + 1;
  const row = 1.75 * rem;
  const gap = 0.25 * rem;
  const pad = 0.5 * rem;

  const hasField = (p: BlueprintPin) =>
    p.kind === 'target' && p.dataType !== 'exec' && (d.fields ?? []).some((f) => f.pin === p.id);
  const colWidth = (kind: 'source' | 'target') => {
    let w = 0;
    for (const p of pins) {
      if (p.kind !== kind) continue;
      let r = 1.5 * rem;
      if (p.label) r += measure(p.label, false);
      if (hasField(p)) r += (p.label ? 0.5 * rem : 0) + 6.5 * rem;
      w = Math.max(w, r);
    }
    return w;
  };
  const body = colWidth('target') + 1.25 * rem + colWidth('source');
  const header =
    1.5 * rem +
    (d.icon ? 1.6 * rem : 0) +
    Math.max(measure(d.title, true), d.subtitle ? measure(d.subtitle, false) * 0.75 : 0);
  const width = Math.max(190, body, header);

  const kind = pins.find((p) => p.id === pinId)?.kind ?? 'target';
  const same = pins.filter((p) => p.kind === kind);
  const i = Math.max(
    0,
    same.findIndex((p) => p.id === pinId),
  );
  return {
    width,
    pin: { x: kind === 'target' ? 0 : width, y: head + pad + i * (row + gap) + row / 2 },
  };
}

/**
 * Position (obere linke Ecke) des neuen Nodes, sodass der Pin `pinId` am Drop-Punkt liegt. Ohne Pin
 * (`pinId` leer, Leertaste) liegt die obere linke Ecke am Punkt. Reine Schaetzung vor dem Messen; der Node
 * rueckt danach nicht nach.
 */
export function placeNode(
  template: BlueprintTemplate,
  pinId: string,
  drop: XY,
  m?: PlaceMetrics,
): XY {
  if (!pinId || !pinsOf(template).some((p) => p.id === pinId)) return { x: drop.x, y: drop.y };
  const { pin } = estimateLayout(template, pinId, m);
  return { x: drop.x - pin.x, y: drop.y - pin.y };
}
