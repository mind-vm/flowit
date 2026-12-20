/** Rahmen-Geometrie (pure, FL-42): welche Rechtecke liegen ganz im Rahmen, Rahmen um eine Auswahl. */

import type { Rect } from '../../types.ts';

/** Ist `inner` vollstaendig in `outer`? Kanten duerfen zusammenfallen (Toleranz 0,01 gegen Rundung). */
export function contains(outer: Rect, inner: Rect): boolean {
  const e = 0.01;
  return (
    inner.x >= outer.x - e &&
    inner.y >= outer.y - e &&
    inner.x + inner.width <= outer.x + outer.width + e &&
    inner.y + inner.height <= outer.y + outer.height + e
  );
}

/** Die IDs aus `candidates`, deren Rechteck ganz im `frame` liegt (ohne `self`). Reihenfolge bleibt erhalten. */
export function containedIds(
  frame: Rect,
  candidates: readonly string[],
  rectOf: (id: string) => Rect | null | undefined,
  self?: string,
): string[] {
  return candidates.filter((id) => {
    if (id === self) return false;
    const r = rectOf(id);
    return r !== null && r !== undefined && contains(frame, r);
  });
}

/**
 * Alle Nodes, die beim Ziehen mitgehen: ab `ids` jeden Rahmen (per `isFrame`) auf Inhalt untersuchen, auch Rahmen
 * in Rahmen. Liefert nur die Zugaben (nicht `ids` selbst). `query` liefert Kandidaten zu einem Rechteck.
 * `members` (Rahmen-Id → Nodes mit `parentId` darauf, FL-95): Ist die Tabelle nicht leer, ist das Dokument im
 * Rahmen-Modus des Hosts und es gehen nur die Mitglieder mit, keine Geometrie (dieselbe Regel wie das Layout).
 */
export function expandFrames(
  ids: readonly string[],
  isFrame: (id: string) => boolean,
  rectOf: (id: string) => Rect | null | undefined,
  query: (r: Rect) => string[],
  members?: ReadonlyMap<string, readonly string[]>,
): string[] {
  const seen = new Set(ids);
  const added: string[] = [];
  const queue = ids.filter(isFrame);
  const byParent = members && members.size > 0 ? members : undefined;
  while (queue.length > 0) {
    const frameId = queue.pop() as string;
    let next: readonly string[];
    if (byParent) next = byParent.get(frameId) ?? [];
    else {
      const rect = rectOf(frameId);
      next = rect ? containedIds(rect, query(rect), rectOf, frameId) : [];
    }
    for (const id of next) {
      if (seen.has(id)) continue;
      seen.add(id);
      added.push(id);
      if (isFrame(id)) queue.push(id);
    }
  }
  return added;
}

export interface FrameAroundOptions {
  /** Rand um die Rechtecke in Flow-Pixeln. Default 24. */
  padding?: number;
  /** Zusatzhoehe oben fuer die Kopfzeile. Default 36. */
  header?: number;
}

/** Rechteck eines Rahmens um `rects` (Vereinigung plus Rand, oben zusaetzlich die Kopfzeile). `null` bei leerer Liste. */
export function frameAround(rects: readonly Rect[], o: FrameAroundOptions = {}): Rect | null {
  if (rects.length === 0) return null;
  const pad = o.padding ?? 24;
  const header = o.header ?? 36;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return {
    x: x0 - pad,
    y: y0 - pad - header,
    width: x1 - x0 + 2 * pad,
    height: y1 - y0 + 2 * pad + header,
  };
}

/**
 * Laufstatus der Mitglieder eines eingeklappten Rahmens zusammengefasst (FL-107): `error` vor `running` (auch
 * `queued`) vor `warning`; `done`, wenn alle Mitglieder mit Status `done` oder `skipped` sind; sonst `''`.
 */
export function summarize(statuses: readonly string[]): string {
  let running = false;
  let warning = false;
  let finished = 0;
  for (const s of statuses) {
    if (s === 'error') return 'error';
    if (s === 'running' || s === 'queued') running = true;
    else if (s === 'warning') warning = true;
    else if (s === 'done' || s === 'skipped') finished++;
  }
  if (running) return 'running';
  if (warning) return 'warning';
  return statuses.length > 0 && finished === statuses.length ? 'done' : '';
}
