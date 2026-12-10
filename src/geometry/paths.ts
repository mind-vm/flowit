import type { EdgePathInput, PathResult, Side, XY } from '../types.ts';

const DIR: Record<Side, XY> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** Rundet auf 2 Nachkommastellen, damit Pfade stabil und kurz bleiben. */
const n = (v: number): number => Math.round(v * 100) / 100;

/** Gerade Linie von Quelle zu Ziel; Labelpunkt = Mitte. */
export function straightPath(p: EdgePathInput): PathResult {
  return {
    d: `M ${n(p.sourceX)},${n(p.sourceY)} L ${n(p.targetX)},${n(p.targetY)}`,
    labelX: (p.sourceX + p.targetX) / 2,
    labelY: (p.sourceY + p.targetY) / 2,
  };
}

/** Kontrollpunkt-Abstand wie bei React Flow: weiter bei Vorwaerts-, gedaempft bei Rueckwaerts-Verlauf. */
function controlOffset(distance: number, curvature: number): number {
  return distance >= 0 ? 0.5 * distance : curvature * 25 * Math.sqrt(-distance);
}

/** Kubische Bezier-Kurve; Austritts-/Eintrittsrichtung folgen den Handle-Seiten. Labelpunkt bei t = 0.5. */
export function bezierPath(p: EdgePathInput): PathResult {
  const curvature = p.curvature ?? 0.25;
  const sd = DIR[p.sourcePosition];
  const td = DIR[p.targetPosition];
  // Abstand entlang der Austrittsachse (Quelle) bzw. Eintrittsachse (Ziel).
  const sOff = controlOffset(
    sd.x !== 0 ? (p.targetX - p.sourceX) * sd.x : (p.targetY - p.sourceY) * sd.y,
    curvature,
  );
  const tOff = controlOffset(
    td.x !== 0 ? (p.sourceX - p.targetX) * td.x : (p.sourceY - p.targetY) * td.y,
    curvature,
  );
  const c1x = p.sourceX + sd.x * sOff;
  const c1y = p.sourceY + sd.y * sOff;
  const c2x = p.targetX + td.x * tOff;
  const c2y = p.targetY + td.y * tOff;
  return {
    d: `M ${n(p.sourceX)},${n(p.sourceY)} C ${n(c1x)},${n(c1y)} ${n(c2x)},${n(c2y)} ${n(p.targetX)},${n(p.targetY)}`,
    labelX: (p.sourceX + 3 * c1x + 3 * c2x + p.targetX) / 8,
    labelY: (p.sourceY + 3 * c1y + 3 * c2y + p.targetY) / 8,
  };
}

/** Stuetzpunkte eines orthogonalen Pfads von Quelle zu Ziel. */
function orthogonalPoints(p: EdgePathInput, offset: number): XY[] {
  const s: XY = { x: p.sourceX, y: p.sourceY };
  const t: XY = { x: p.targetX, y: p.targetY };
  const sd = DIR[p.sourcePosition];
  const td = DIR[p.targetPosition];
  const s1: XY = { x: s.x + sd.x * offset, y: s.y + sd.y * offset };
  const t1: XY = { x: t.x + td.x * offset, y: t.y + td.y * offset };
  const sHoriz = sd.x !== 0;
  const tHoriz = td.x !== 0;

  if (sHoriz && tHoriz) {
    if (sd.x === td.x) {
      // Gleiche Seite: U-Form ausserhalb beider Handles.
      const x = sd.x > 0 ? Math.max(s1.x, t1.x) : Math.min(s1.x, t1.x);
      return [s, { x, y: s.y }, { x, y: t.y }, t];
    }
    if ((t1.x - s1.x) * sd.x >= 0) {
      const x = (s.x + t.x) / 2;
      return [s, { x, y: s.y }, { x, y: t.y }, t];
    }
    const y = (s.y + t.y) / 2;
    return [s, s1, { x: s1.x, y }, { x: t1.x, y }, t1, t];
  }
  if (!sHoriz && !tHoriz) {
    if (sd.y === td.y) {
      const y = sd.y > 0 ? Math.max(s1.y, t1.y) : Math.min(s1.y, t1.y);
      return [s, { x: s.x, y }, { x: t.x, y }, t];
    }
    if ((t1.y - s1.y) * sd.y >= 0) {
      const y = (s.y + t.y) / 2;
      return [s, { x: s.x, y }, { x: t.x, y }, t];
    }
    const x = (s.x + t.x) / 2;
    return [s, s1, { x, y: s1.y }, { x, y: t1.y }, t1, t];
  }
  // Gemischt: ein Knick.
  return sHoriz ? [s, { x: t.x, y: s.y }, t] : [s, { x: s.x, y: t.y }, t];
}

/** Entfernt doppelte aufeinanderfolgende Punkte. */
function dedupe(points: XY[]): XY[] {
  return points.filter((pt, i) => {
    const prev = points[i - 1];
    return !prev || prev.x !== pt.x || prev.y !== pt.y;
  });
}

/** Mittelpunkt entlang der Polylinie (nach Bogenlaenge). */
function polylineMidpoint(points: XY[]): XY {
  const first = points[0] ?? { x: 0, y: 0 };
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as XY;
    const b = points[i] as XY;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  if (total === 0) return first;
  let remaining = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as XY;
    const b = points[i] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (remaining <= len && len > 0) {
      const f = remaining / len;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    remaining -= len;
  }
  return points[points.length - 1] ?? first;
}

/** Polylinie als SVG-Pfad; Ecken werden mit Radius `r` (auf die Segmentlaenge begrenzt) abgerundet. */
function roundedPolyline(points: XY[], r: number): string {
  const first = points[0];
  if (!first) return '';
  let d = `M ${n(first.x)},${n(first.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1] as XY;
    const b = points[i] as XY;
    const c = points[i + 1] as XY;
    const lenAB = Math.hypot(b.x - a.x, b.y - a.y);
    const lenBC = Math.hypot(c.x - b.x, c.y - b.y);
    const rad = Math.min(r, lenAB / 2, lenBC / 2);
    if (rad <= 0) {
      d += ` L ${n(b.x)},${n(b.y)}`;
      continue;
    }
    const p1x = b.x + ((a.x - b.x) / lenAB) * rad;
    const p1y = b.y + ((a.y - b.y) / lenAB) * rad;
    const p2x = b.x + ((c.x - b.x) / lenBC) * rad;
    const p2y = b.y + ((c.y - b.y) / lenBC) * rad;
    d += ` L ${n(p1x)},${n(p1y)} Q ${n(b.x)},${n(b.y)} ${n(p2x)},${n(p2y)}`;
  }
  const last = points[points.length - 1] as XY;
  if (points.length > 1) d += ` L ${n(last.x)},${n(last.y)}`;
  return d;
}

function orthogonal(p: EdgePathInput, radius: number): PathResult {
  const points = dedupe(orthogonalPoints(p, p.offset ?? 20));
  const mid = polylineMidpoint(points);
  return { d: roundedPolyline(points, radius), labelX: mid.x, labelY: mid.y };
}

/** Rechtwinkliger Pfad mit scharfen Ecken. */
export function stepPath(p: EdgePathInput): PathResult {
  return orthogonal(p, 0);
}

/** Rechtwinkliger Pfad mit abgerundeten Ecken (`borderRadius`, Default 5). */
export function smoothStepPath(p: EdgePathInput): PathResult {
  return orthogonal(p, p.borderRadius ?? 5);
}
