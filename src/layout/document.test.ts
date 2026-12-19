import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowNode, Rect, XY } from '../types.ts';
import { layoutInput } from './document.ts';
import { estimateSize, layoutGraph } from './layered.ts';

// Rechnungsfreigabe (Golden aus thinking-core, P56), alle Positionen {0,0}. Rahmen legt der Test an wie die Demo
// `examples/workflow-blueprint/frames.html`: ein `comment` je Abschnitt (Id-Präfix vor dem ersten `/`), Datenknoten
// `#<Verbraucher>#<pin>` gehören zum Abschnitt ihres Verbrauchers; `#input`, `#const:*`, `#var:*` und
// `/agent:klassifizieren` bleiben außerhalb.
const fixture = JSON.parse(
  readFileSync(
    new URL('../../examples/workflow-blueprint/rechnungsfreigabe.blueprint.json', import.meta.url),
    'utf8',
  ),
) as { blueprint: { nodes: FlowNode[]; edges: FlowEdge[] } };

const SECTIONS = ['prüfung', 'rechnung', 'versand', 'zahlung'];
const frameId = (s: string) => `frame:${s}`;

function sectionOf(id: string): string | undefined {
  let own = id;
  if (id.startsWith('#')) {
    const last = id.lastIndexOf('#');
    if (last <= 0) return undefined;
    own = id.slice(1, last);
  }
  const slash = own.indexOf('/');
  return slash > 0 ? own.slice(0, slash) : undefined;
}

function withFrames(sections = SECTIONS): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const frames: FlowNode[] = sections.map((s) => ({
    id: frameId(s),
    type: 'comment',
    position: { x: 0, y: 0 },
    data: { title: s },
  }));
  const nodes = fixture.blueprint.nodes.map((n): FlowNode => {
    const s = sectionOf(n.id);
    return s ? { ...n, parentId: frameId(s) } : { ...n };
  });
  return { nodes: [...frames, ...nodes], edges: fixture.blueprint.edges.map((e) => ({ ...e })) };
}

function run(doc: { nodes: FlowNode[]; edges: FlowEdge[] }) {
  const inp = layoutInput(doc.nodes, doc.edges);
  const r = layoutGraph(inp.nodes, inp.edges, { direction: 'LR', frameFlow: 'TB' });
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const rect = (id: string): Rect => {
    const p = r.positions.get(id) as XY;
    const s = r.sizes.get(id) ?? estimateSize(byId.get(id) as FlowNode);
    return { x: p.x, y: p.y, width: s.width, height: s.height };
  };
  return { r, rect };
}

const inside = (o: Rect, i: Rect) =>
  i.x >= o.x && i.y >= o.y && i.x + i.width <= o.x + o.width && i.y + i.height <= o.y + o.height;
const hit = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('Rahmen per parentId (FL-95), Rechnungsfreigabe', () => {
  it('layoutInput: parentId auf einen Rahmen hat Vorrang vor der Geometrie, auch ohne Positionen', () => {
    const doc = withFrames();
    for (const positions of [true, false]) {
      const inp = layoutInput(doc.nodes, doc.edges, { positions });
      const g = (id: string) => inp.nodes.find((n) => n.id === id)?.group;
      expect(g('prüfung/approval:finance')).toBe('frame:prüfung');
      expect(g('#prüfung/branch:über Limit#cond')).toBe('frame:prüfung');
      expect(g('#zahlung/effect:notify#2')).toBe('frame:zahlung');
      expect(g('versand/stage:versand')).toBe('frame:versand');
      // {0,0} liegt geometrisch in jedem Rahmen: ein Rahmen mit Mitgliedern per parentId nimmt keine dazu.
      expect(g('#input')).toBeUndefined();
      expect(g('#const:LIMIT')).toBeUndefined();
      expect(g('/agent:klassifizieren')).toBeUndefined();
      expect(g('frame:rechnung')).toBeUndefined();
    }
  });

  it('frameFlow TB: Rahmen untereinander in Exec-Reihenfolge, Inhalt LR, jeder Node ganz in seinem Rahmen', () => {
    const doc = withFrames();
    const { r, rect } = run(doc);
    const frames = SECTIONS.map((s) => rect(frameId(s)));
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1] as Rect;
      const b = frames[i] as Rect;
      expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    }
    for (let i = 0; i < frames.length; i++)
      for (let k = i + 1; k < frames.length; k++)
        expect(hit(frames[i] as Rect, frames[k] as Rect)).toBe(false);

    for (const n of doc.nodes) {
      if (n.type === 'comment') continue;
      const s = sectionOf(n.id);
      const nr = rect(n.id);
      if (s) expect(inside(rect(frameId(s)), nr), `${n.id} in ${s}`).toBe(true);
      else for (const f of frames) expect(hit(f, nr), `${n.id} außerhalb`).toBe(false);
    }
    // Im Rahmen läuft der Ablauf von links nach rechts.
    const x = (id: string) => (r.positions.get(id) as XY).x;
    expect(x('prüfung/stage:prüfung')).toBeLessThan(x('prüfung/branch:über Limit'));
    expect(x('rechnung/code:createInvoice')).toBeLessThan(x('rechnung/fork:1'));
    expect(x('zahlung/stage:zahlung')).toBeLessThan(x('zahlung/wait:signal zahlungseingang'));
    // Nodes ohne Exec-Kante auf der Wurzelebene stehen in der ersten Ebene (über dem ersten Rahmen).
    const first = frames[0] as Rect;
    for (const id of ['#input', '#const:LIMIT', '#var:text']) {
      const nr = rect(id);
      expect(nr.y + nr.height).toBeLessThanOrEqual(first.y);
    }
  });

  it('ein Datendraht von Abschnitt 4 nach 1 ändert die Reihenfolge nicht', () => {
    const doc = withFrames([...SECTIONS].reverse()); // zahlung zuerst im Dokument
    doc.edges.push({
      id: 'quer',
      source: 'zahlung/wait:signal zahlungseingang',
      sourceHandle: 'v:',
      target: 'prüfung/approval:finance',
      targetHandle: 'a:data.kunde',
    });
    const { rect } = run(doc);
    const ys = SECTIONS.map((s) => rect(frameId(s)).y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  });

  it('ein leerer Rahmen nimmt im Rahmen-Modus keine losen Nodes an {0,0} auf', () => {
    const doc = withFrames();
    doc.nodes.unshift({ id: 'frame:leer', type: 'comment', position: { x: 0, y: 0 }, data: {} });
    const inp = layoutInput(doc.nodes, doc.edges);
    const g = (id: string) => inp.nodes.find((n) => n.id === id)?.group;
    for (const id of [
      '#input',
      '#const:LIMIT',
      '#var:text',
      '/agent:klassifizieren',
      'frame:prüfung',
    ])
      expect(g(id), id).toBeUndefined();
    expect(g('prüfung/stage:prüfung')).toBe('frame:prüfung');
    const { rect } = run(doc);
    const empty = rect('frame:leer');
    for (const id of ['#input', '#const:LIMIT', '/agent:klassifizieren'])
      expect(hit(empty, rect(id)), id).toBe(false);
  });

  it('parentId auf einen Nicht-Rahmen wird ignoriert (Geometrie gilt)', () => {
    const nodes: FlowNode[] = [
      { id: 'a', type: 'default', position: { x: 50, y: 80 }, data: {}, width: 100, height: 40 },
      {
        id: 'b',
        type: 'default',
        position: { x: 900, y: 900 },
        data: {},
        width: 100,
        height: 40,
        parentId: 'a',
      },
      { id: 'fr', type: 'comment', position: { x: 0, y: 0 }, data: {}, width: 400, height: 300 },
    ];
    const inp = layoutInput(nodes, []);
    expect(inp.nodes.find((n) => n.id === 'a')?.group).toBe('fr');
    expect(inp.nodes.find((n) => n.id === 'b')?.group).toBeUndefined();
  });
});
