/**
 * Kompatibilitaetsregeln fuer Pins (pure, plan 1.9). Keine DOM- oder Store-Abhaengigkeit.
 *
 * Regeln: Exec verbindet nur mit Exec; Daten nie mit Exec. Gleicher Typ passt, `any` passt zu jedem
 * Daten-Typ, sonst entscheidet `accepts` des Ziel-Typs (implizite Konvertierung).
 */

import type { Translate } from '../i18n.ts';
import type { CompatResult } from '../types.ts';
import { bpT } from './messages.ts';
import { ANY, EXEC, type PinRegistry, pinLabel } from './pinTypes.ts';

export function checkPins(
  reg: PinRegistry,
  source: string,
  target: string,
  t: Translate = bpT,
): CompatResult {
  const l = (id: string) => pinLabel(reg, id);
  for (const id of [source, target]) {
    if (!reg.has(id) && id !== ANY) return { ok: false, reason: t('bp.unknown', { id }) };
  }
  if (source === EXEC || target === EXEC) {
    return source === target ? { ok: true } : { ok: false, reason: t('bp.execData') };
  }
  if (source === target || source === ANY || target === ANY) return { ok: true };
  if (reg.get(target)?.accepts?.includes(source)) return { ok: true };
  return { ok: false, reason: t('bp.noConvert', { a: l(source), b: l(target) }) };
}

/** `true`, wenn die Verbindung eine implizite Konvertierung braucht (Typen verschieden, weder `any` noch Exec). */
export function needsConversion(source: string, target: string): boolean {
  return source !== target && source !== ANY && target !== ANY && source !== EXEC;
}

export interface GraphEdge {
  source: string;
  target: string;
  /** Exec- oder Daten-Edge; Zyklen werden je Art getrennt geprueft. */
  exec: boolean;
}

/** Entsteht durch `from -> to` ein Zyklus? Erreichbarkeit von `to` nach `from` ueber gleichartige Edges. */
export function wouldCycle(edges: GraphEdge[], from: string, to: string, exec: boolean): boolean {
  if (from === to) return true;
  const next = new Map<string, string[]>();
  for (const e of edges) {
    if (e.exec !== exec) continue;
    const l = next.get(e.source);
    if (l) l.push(e.target);
    else next.set(e.source, [e.target]);
  }
  const seen = new Set<string>([to]);
  const stack = [to];
  while (stack.length > 0) {
    const n = stack.pop() as string;
    if (n === from) return true;
    for (const m of next.get(n) ?? []) {
      if (!seen.has(m)) {
        seen.add(m);
        stack.push(m);
      }
    }
  }
  return false;
}
