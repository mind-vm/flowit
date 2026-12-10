import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowNode } from '../../types.ts';
import { createFragment, fragmentOrigin, instantiateFragment, parseFragment } from './fragment.ts';

const node = (id: string, x: number, y: number): FlowNode => ({
  id,
  type: 'default',
  position: { x, y },
  data: { label: id },
  selected: true,
});
const edge = (id: string, source: string, target: string): FlowEdge => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
});

describe('fragment', () => {
  const nodes = [node('a', 10, 20), node('b', 110, 70)];
  const edges = [edge('e1', 'a', 'b'), edge('e2', 'b', 'outside')];

  it('behaelt nur interne Edges und entfernt selected', () => {
    const f = createFragment(nodes, edges);
    expect(f.edges.map((e) => e.id)).toEqual(['e1']);
    expect(f.nodes.every((n) => n.selected === undefined)).toBe(true);
    expect(fragmentOrigin(f)).toEqual({ x: 10, y: 20 });
  });

  it('Roundtrip ueber JSON-Text', () => {
    const f = createFragment(nodes, edges);
    expect(parseFragment(JSON.stringify(f))).toEqual(f);
  });

  it('ignoriert fremden Text und kaputte Strukturen', () => {
    expect(parseFragment('hallo')).toBeNull();
    expect(parseFragment('{"nodes":[]}')).toBeNull();
    expect(parseFragment('{"kind":"flowit-fragment"')).toBeNull();
    expect(
      parseFragment('{"kind":"flowit-fragment","version":1,"nodes":[],"edges":[]}'),
    ).toBeNull();
    expect(
      parseFragment('{"kind":"flowit-fragment","version":1,"nodes":[{"id":1}],"edges":[]}'),
    ).toBeNull();
  });

  it('instanziiert mit neuen IDs, Versatz und umgehaengten Edges', () => {
    const f = createFragment(nodes, edges);
    let n = 0;
    const out = instantiateFragment(f, { x: 5, y: 7 }, () => `n${++n}`);
    expect(out.nodes.map((x) => x.id)).toEqual(['n1', 'n2']);
    expect(out.nodes[0]?.position).toEqual({ x: 15, y: 27 });
    expect(out.edges).toHaveLength(1);
    expect(out.edges[0]).toMatchObject({ id: 'n3', source: 'n1', target: 'n2' });
    // Original unveraendert
    expect(f.nodes[0]?.id).toBe('a');
  });
});
