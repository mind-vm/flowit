import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Haelt llms.txt, llms-full.txt und den Skill mit dem Code synchron (siehe CLAUDE.md). */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const full = read('llms-full.txt');

describe('llms-full.txt', () => {
  it('nennt jedes Plugin unter src/plugins/', () => {
    const plugins = readdirSync(join(root, 'src/plugins'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    expect(plugins.length).toBeGreaterThan(10);
    const missing = plugins.filter((p) => !new RegExp(`\`${p}[\`(]|\`${p}\\b`).test(full));
    expect(missing).toEqual([]);
  });

  it('nennt jedes Event aus FlowEventMap', () => {
    const src = read('src/types.ts');
    const body = src.slice(src.indexOf('export interface FlowEventMap {'));
    const block = body.slice(0, body.indexOf('\n}\n'));
    const events = [...block.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1] as string);
    expect(events.length).toBeGreaterThan(30);
    const missing = events.filter((e) => !new RegExp(`\`${e}\``).test(full));
    expect(missing).toEqual([]);
  });

  it('nennt jedes Attribut der Web Component', () => {
    const src = read('src/wc/flowit-editor.ts');
    const m = /const OBSERVED = \[([^\]]+)\]/.exec(src);
    const attrs = [...(m?.[1] ?? '').matchAll(/'([\w-]+)'/g)].map((x) => x[1] as string);
    expect(attrs.length).toBeGreaterThan(10);
    const missing = attrs.filter((a) => !new RegExp(`\`${a}\``).test(full));
    expect(missing).toEqual([]);
  });

  it('nennt jedes Plugin-Token der Web Component', () => {
    const src = read('src/wc/flowit-editor.ts');
    const m = /const PLUGIN_TOKENS = \[([^\]]+)\]/.exec(src);
    const tokens = [...(m?.[1] ?? '').matchAll(/'([\w-]+)'/g)].map((x) => x[1] as string);
    const missing = tokens.filter((t) => !full.includes(t));
    expect(missing).toEqual([]);
  });

  it('verweist auf das Schema und die Version stimmt', () => {
    expect(full).toContain(
      'raw.githubusercontent.com/mind-vm/flowit/main/schema/flowit.schema.json',
    );
    const pkg = JSON.parse(read('package.json')) as { version: string };
    expect(full).toContain(`Flowit ${pkg.version}`);
  });
});

describe('llms.txt', () => {
  const txt = read('llms.txt');
  const links = [...txt.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((m) => m[1] as string);
  const prefix = 'https://raw.githubusercontent.com/mind-vm/flowit/main/';

  it('folgt dem llmstxt.org-Format: H1, Zitat, H2-Abschnitte', () => {
    expect(txt.startsWith('# Flowit\n')).toBe(true);
    expect(txt).toMatch(/^> .+/m);
    expect(txt.match(/^## /gm)?.length).toBeGreaterThanOrEqual(3);
  });

  it('alle Links zeigen auf existierende Dateien im Repo', () => {
    expect(links.length).toBeGreaterThan(10);
    for (const url of links) {
      expect(url.startsWith(prefix), url).toBe(true);
      expect(existsSync(join(root, url.slice(prefix.length))), url).toBe(true);
    }
  });

  it('verlinkt jede Datei in docs/ ausser Plaenen und Fachkonzept', () => {
    const docs = readdirSync(join(root, 'docs')).filter(
      (f) => f.endsWith('.md') && !/^(plan|plan-etappe\d+|fachkonzept)\.md$/.test(f),
    );
    const missing = docs.filter((f) => !links.includes(`${prefix}docs/${f}`));
    expect(missing).toEqual([]);
  });
});

describe('Skill', () => {
  it('hat Frontmatter mit name und description', () => {
    const s = read('skills/flowit/SKILL.md');
    expect(s).toMatch(/^---\nname: flowit\ndescription: .{80,}\n---\n/);
  });

  it('verweist nur auf vorhandene Dateien unter skills/flowit/', () => {
    const s = read('skills/flowit/SKILL.md');
    const refs = [...s.matchAll(/\]\((reference\/[^)#]+)\)/g)].map((m) => m[1] as string);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(existsSync(join(root, 'skills/flowit', r)), r).toBe(true);
  });

  it('JS-Rezepte stehen unveraendert in examples/agent-recipes/index.html', () => {
    const md = read('skills/flowit/reference/recipes.md');
    const page = read('examples/agent-recipes/index.html').replace(/\s+/g, ' ');
    const blocks = [...md.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1] as string);
    expect(blocks.length).toBe(12);
    for (const b of blocks) {
      for (const line of b.split('\n').map((l) => l.trim().replace(/\s+/g, ' '))) {
        if (line && !line.startsWith('//')) expect(page, line).toContain(line);
      }
    }
  });
});
