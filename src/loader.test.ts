// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { camel, createPluginLoader, kebab } from './loader.ts';

describe('loadPlugins', () => {
  let registry: Record<string, unknown>;
  let scripts: HTMLScriptElement[];
  const make = (extra: Partial<Parameters<typeof createPluginLoader>[0]> = {}) =>
    createPluginLoader({
      base: () => 'https://cdn.example/flowit/plugins/',
      nonce: () => 'abc',
      integrity: () => ({ minimap: 'sha384-xyz' }),
      registry: () => registry,
      inject: (s) => void scripts.push(s),
      ...extra,
    });
  /** Simuliert das Laden: das Plugin meldet sich an (oder nicht) und `load` feuert. */
  const finish = (s: HTMLScriptElement, key: string | null) => {
    if (key) registry[key] = {};
    s.dispatchEvent(new Event('load'));
  };

  beforeEach(() => {
    registry = {};
    scripts = [];
  });

  it('wandelt Namen zwischen kebab-case und camelCase', () => {
    expect(camel('box-select')).toBe('boxSelect');
    expect(kebab('boxSelect')).toBe('box-select');
  });

  it('laedt per script relativ zur Basis, mit nonce, integrity und crossorigin', async () => {
    const load = make();
    const p = load(['minimap', 'box-select']);
    expect(scripts.map((s) => s.src)).toEqual([
      'https://cdn.example/flowit/plugins/minimap.iife.js',
      'https://cdn.example/flowit/plugins/box-select.iife.js',
    ]);
    expect(scripts[0]?.nonce).toBe('abc');
    expect(scripts[0]?.integrity).toBe('sha384-xyz');
    expect(scripts[0]?.crossOrigin).toBe('anonymous');
    // ohne bekannten Hash: keine integrity
    expect(scripts[1]?.integrity).toBe('');
    finish(scripts[0] as HTMLScriptElement, 'minimap');
    finish(scripts[1] as HTMLScriptElement, 'boxSelect');
    await p;
  });

  it('laedt jede Datei hoechstens einmal; parallele Aufrufe teilen sich das Promise', async () => {
    const load = make();
    const a = load(['minimap']);
    const b = load(['minimap', 'minimap']);
    expect(scripts).toHaveLength(1);
    finish(scripts[0] as HTMLScriptElement, 'minimap');
    await Promise.all([a, b]);
    // schon angemeldet: kein weiteres Script
    await load(['minimap']);
    expect(scripts).toHaveLength(1);
  });

  it('lehnt mit dem Plugin-Namen ab (Fehler) und erlaubt danach einen neuen Versuch', async () => {
    const load = make();
    const p = load(['minimap']);
    (scripts[0] as HTMLScriptElement).dispatchEvent(new Event('error'));
    await expect(p).rejects.toThrow(/Plugin "minimap"/);
    const again = load(['minimap']);
    expect(scripts).toHaveLength(2);
    finish(scripts[1] as HTMLScriptElement, 'minimap');
    await again;
  });

  it('lehnt ab, wenn sich die Datei nicht anmeldet', async () => {
    const load = make();
    const p = load(['controls']);
    finish(scripts[0] as HTMLScriptElement, null);
    await expect(p).rejects.toThrow(/Plugin "controls".*did not register/);
  });

  it('nutzt eine andere Basis-URL (pluginBase)', async () => {
    let base = 'https://a.example/x/';
    const load = make({ base: () => base });
    const p = load(['lod']);
    base = 'https://b.example/y/';
    const q = load(['history']);
    expect(scripts.map((s) => s.src)).toEqual([
      'https://a.example/x/lod.iife.js',
      'https://b.example/y/history.iife.js',
    ]);
    finish(scripts[0] as HTMLScriptElement, 'lod');
    finish(scripts[1] as HTMLScriptElement, 'history');
    await Promise.all([p, q]);
  });
});
