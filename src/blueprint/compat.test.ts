import { describe, expect, it } from 'vitest';
import { checkPins, needsConversion, wouldCycle } from './compat.ts';
import { createPinRegistry, pinColor, pinShape } from './pinTypes.ts';

const reg = createPinRegistry([
  { id: 'any' },
  { id: 'bool', label: 'Boolean' },
  { id: 'int', label: 'Integer' },
  { id: 'float', label: 'Float', accepts: ['int'] },
  { id: 'string', label: 'String', accepts: ['int', 'float', 'bool'] },
]);

describe('checkPins', () => {
  const types = ['exec', 'any', 'bool', 'int', 'float', 'string'];
  const ok = (s: string, t: string) => checkPins(reg, s, t).ok;

  it('Matrix', () => {
    const expected: Record<string, string[]> = {
      exec: ['exec'],
      any: ['any', 'bool', 'int', 'float', 'string'],
      bool: ['any', 'bool', 'string'],
      int: ['any', 'int', 'float', 'string'],
      float: ['any', 'float', 'string'],
      string: ['any', 'string'],
    };
    for (const s of types)
      for (const t of types) expect(ok(s, t), `${s} -> ${t}`).toBe(expected[s]?.includes(t));
  });

  it('Exec und Daten verbieten sich mit Begründung', () => {
    expect(checkPins(reg, 'exec', 'int').reason).toMatch(/Ausführung/);
    expect(checkPins(reg, 'string', 'exec').ok).toBe(false);
  });

  it('Begründung nennt die Labels', () => {
    expect(checkPins(reg, 'string', 'int').reason).toBe(
      'String lässt sich nicht in Integer umwandeln',
    );
  });

  it('unbekannter Typ wird abgelehnt', () => {
    expect(checkPins(reg, 'foo', 'int').ok).toBe(false);
  });

  it('exec ist immer registriert, Form und Farbe', () => {
    expect(pinShape(reg, 'exec')).toBe('exec');
    expect(pinShape(reg, 'int')).toBe('circle');
    expect(pinColor(reg, 'int')).toContain('--flowit-pin-int');
    expect(pinColor(createPinRegistry([{ id: 'x', color: '#f00' }]), 'x')).toBe('#f00');
  });
});

describe('needsConversion', () => {
  it('nur bei verschiedenen konkreten Datentypen', () => {
    expect(needsConversion('int', 'float')).toBe(true);
    expect(needsConversion('int', 'int')).toBe(false);
    expect(needsConversion('int', 'any')).toBe(false);
    expect(needsConversion('exec', 'exec')).toBe(false);
  });
});

describe('wouldCycle', () => {
  const edges = [
    { source: 'a', target: 'b', exec: false },
    { source: 'b', target: 'c', exec: false },
    { source: 'c', target: 'a', exec: true },
  ];
  it('erkennt Daten-Zyklus', () => {
    expect(wouldCycle(edges, 'c', 'a', false)).toBe(true);
    expect(wouldCycle(edges, 'a', 'c', false)).toBe(false);
  });
  it('trennt Exec und Daten', () => {
    expect(wouldCycle(edges, 'b', 'c', true)).toBe(false);
    expect(wouldCycle(edges, 'a', 'c', true)).toBe(true); // c -> a (exec) schliesst a -> c
  });
  it('Selbstschleife zählt als Zyklus', () => {
    expect(wouldCycle([], 'a', 'a', false)).toBe(true);
  });
});
