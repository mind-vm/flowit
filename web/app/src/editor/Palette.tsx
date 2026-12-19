import type { Flow, XY } from '@mind-vm/flowit';
import { useFlow } from '@mind-vm/flowit-react';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { PaletteItem } from './kinds';
import { newId } from './kit';

export const PALETTE_MIME = 'application/x-flowit-palette';

const snap = (p: XY): XY => ({ x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 });

/** Legt einen Node aus der Vorlage an (Position in Flow-Koordinaten) und waehlt ihn aus. */
export function addFromPalette(flow: Flow, item: PaletteItem, pos: XY): string {
  const id = newId(item.type === 'blueprint' ? String(item.data.op ?? 'node') : item.type);
  flow.addNodes({ id, type: item.type, position: snap(pos), data: structuredClone(item.data) });
  flow.setSelection({ nodes: [id], edges: [] });
  return id;
}

let spread = 0;

/** Seitenleiste mit Bausteinen: ziehen auf die Flaeche oder anklicken (Mitte des Ausschnitts). */
export function Palette({ items, onAdded }: { items: PaletteItem[]; onAdded?: () => void }) {
  const flow = useFlow();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, PaletteItem[]>();
    for (const it of items) {
      if (needle && !`${it.title} ${it.text} ${it.category}`.toLowerCase().includes(needle))
        continue;
      map.set(it.category, [...(map.get(it.category) ?? []), it]);
    }
    return [...map];
  }, [items, q]);

  const addCentered = (item: PaletteItem) => {
    if (!flow) return;
    const canvas = document.querySelector<HTMLElement>('[data-testid="canvas"]');
    const r = canvas?.getBoundingClientRect();
    const k = (spread++ % 5) * 24;
    const center = flow.screenToFlow({
      x: (r?.left ?? 0) + (r?.width ?? 0) / 2 + k,
      y: (r?.top ?? 0) + (r?.height ?? 0) / 2 + k,
    });
    addFromPalette(flow, item, { x: center.x - 80, y: center.y - 30 });
    onAdded?.();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="relative p-3">
        <Search className="pointer-events-none absolute top-1/2 left-5.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Bausteine suchen"
          aria-label="Bausteine suchen"
          className="pl-8"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {groups.map(([cat, list]) => (
          <section key={cat} className="mb-3">
            <h3 className="mb-1 px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {cat}
            </h3>
            <ul className="grid gap-1" aria-label={cat}>
              {list.map((it) => (
                <li key={it.id}>
                  <button
                    type="button"
                    draggable
                    data-palette={it.id}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(PALETTE_MIME, it.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => addCentered(it)}
                    className={cn(
                      'flex w-full cursor-grab items-center gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-left',
                      'hover:border-border hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing',
                    )}
                  >
                    <span className={cn('size-2.5 shrink-0 rounded-full', it.dot)} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{it.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {it.text}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {groups.length === 0 && (
          <p className="px-1 text-sm text-muted-foreground">Nichts gefunden.</p>
        )}
        <p className="mt-2 px-1 text-xs text-muted-foreground">
          Auf die Fläche ziehen oder anklicken.
          {items[0]?.type === 'blueprint' ? ' Leertaste auf der Fläche öffnet die Suche.' : ''}
        </p>
      </div>
    </div>
  );
}
