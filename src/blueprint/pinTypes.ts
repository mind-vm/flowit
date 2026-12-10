/**
 * Pin-Typ-Registry (plan 1.9, FL-21). DOM-frei. `exec` ist reserviert und immer registriert.
 */

import type { PinType } from '../types.ts';

export const EXEC = 'exec';
export const ANY = 'any';

export type PinRegistry = Map<string, PinType>;

/** Typisierte Identitaet fuer Pin-Typ-Definitionen (Autovervollstaendigung, kein Laufzeiteffekt). */
export function definePinType(type: PinType): PinType {
  return type;
}

/** Registry aus den Optionen; `exec` wird ergaenzt bzw. in der Form auf `exec` festgelegt. */
export function createPinRegistry(types: PinType[], execLabel = 'Execution'): PinRegistry {
  const reg: PinRegistry = new Map();
  reg.set(EXEC, { id: EXEC, label: execLabel, shape: 'exec' });
  for (const t of types) {
    if (t.id === EXEC) reg.set(EXEC, { ...reg.get(EXEC), ...t, id: EXEC, shape: 'exec' });
    else reg.set(t.id, t);
  }
  return reg;
}

/** CSS-Farbe eines Pin-Typs: `color` oder Token `--flowit-pin-<id>`. */
export function pinColor(reg: PinRegistry, id: string): string {
  return reg.get(id)?.color ?? `var(--flowit-pin-${id}, var(--flowit-edge-color))`;
}

export function pinLabel(reg: PinRegistry, id: string): string {
  return reg.get(id)?.label ?? id;
}

export function pinShape(reg: PinRegistry, id: string): NonNullable<PinType['shape']> {
  return id === EXEC ? 'exec' : (reg.get(id)?.shape ?? 'circle');
}
