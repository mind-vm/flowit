import { describe, expect, it } from 'vitest';
import { resizeRect } from './resize.ts';

const lim = { minWidth: 50, minHeight: 30, maxWidth: 400, maxHeight: 300 };
const r = { x: 100, y: 100, width: 200, height: 100 };

describe('resizeRect', () => {
  it('se waechst nach rechts unten', () => {
    expect(resizeRect(r, 'se', 20, 10, lim)).toEqual({ x: 100, y: 100, width: 220, height: 110 });
  });
  it('nw haelt die rechte untere Ecke fest', () => {
    expect(resizeRect(r, 'nw', -20, -10, lim)).toEqual({ x: 80, y: 90, width: 220, height: 110 });
  });
  it('Minimum: gegenueberliegende Kante bleibt stehen', () => {
    expect(resizeRect(r, 'w', 500, 0, lim)).toEqual({ x: 250, y: 100, width: 50, height: 100 });
    expect(resizeRect(r, 'n', 0, 500, lim)).toEqual({ x: 100, y: 170, width: 200, height: 30 });
  });
  it('Maximum', () => {
    expect(resizeRect(r, 'e', 900, 0, lim).width).toBe(400);
    expect(resizeRect(r, 'w', -900, 0, lim)).toMatchObject({ x: -100, width: 400 });
  });
  it('Kantengriffe aendern nur eine Achse', () => {
    expect(resizeRect(r, 'e', 10, 99, lim)).toEqual({ x: 100, y: 100, width: 210, height: 100 });
  });
});
