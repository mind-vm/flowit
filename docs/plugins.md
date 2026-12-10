# Plugins

Alles jenseits des Kerns ist ein Plugin: `createFlow(el, { plugins: [...] })` oder später `flow.use(plugin)`.
`use` liefert die Deinstallation. Im IIFE stehen sie unter `Flowit.plugins.<name>.<fabrik>`, im ESM-Bundle als
benannte Exporte. Die Gesamtdemo (`examples/full/`) nutzt alle zusammen.

| Plugin | Fabrik | Inhalt | Demo |
|---|---|---|---|
| `controls` | `controls({ position, showZoom, showFitView, showLock, orientation, labels })` | Zoom +/−, Fit View, Lock (`readonly`) | `comfort-view` |
| `minimap` | `minimap({ position, width, height, nodeColor, pannable })` | Übersichtskarte, Klick/Drag pannt | `comfort-view` |
| `boxSelect` | `boxSelect({ mode: 'partial' \| 'full' })` | Shift+Drag im Leeren wählt per Rahmen | `comfort-edit` |
| `helperLines` | `helperLines({ tolerance })` | Ausrichtungslinien und Einrasten beim Verschieben | `comfort-edit` |
| `nodeToolbar` | `nodeToolbar({ render, position, align, visible, filter })`, `toolbarButton(...)` | Aktionsleiste am Node | `comfort-node` |
| `nodeResizer` | `nodeResizer({ minWidth, minHeight, maxWidth, maxHeight, visible, resizable, limits })` | Größe per Griff ändern | `comfort-node` |
| `clipboard` | `clipboard({ offset, pasteAtPointer })` | Strg+C/X/V/D; API `copy`, `cut`, `paste(pos)`, `duplicate` | `comfort-menu` |
| `contextMenu` | `contextMenu({ items, selectOnOpen })` | Kontextmenü für Node, Edge, Fläche | `comfort-menu` |
| `history` | `history({ maxSize, mergeMs, onChange })` | Undo/Redo (Strg+Z, Strg+Shift+Z, Strg+Y); API `undo`, `redo`, `canUndo`, `subscribe` | `history` |
| `blueprint` | `blueprint({ pinTypes, allowCycles })` | Exec-/Daten-Pins, [Blueprint](blueprint.md) | `blueprint` |

Optionen im Detail: Typen `ControlsOptions` usw. in `dist/types/` und die Kommentare in
`src/plugins/<name>/index.ts`.

## Eigenes Plugin schreiben

> Performance-Regel: Während Gesten nie `class`/`style` an `.flowit` oder `.flowit-viewport` ändern (mit Tabler
> invalidiert das den ganzen Teilbaum, 100+ ms bei 2.000 Nodes). Zustände auf Overlay, Node oder Edge legen,
> siehe [performance.md](performance.md).

Ein Plugin ist ein Objekt `{ name, install(flow, ctx) }`. `install` darf eine Aufräumfunktion zurückgeben; sie läuft
bei `destroy()` und beim Deinstallieren.

```js
function logPlugin() {
  return {
    name: 'log',
    install(flow, ctx) {
      const off = flow.on('changes', (set) => console.log(set.origin, set.changes.length));
      const offKey = ctx.keymap.register('Mod+l', () => { console.log(flow.toJSON()); return true; });
      return () => { off(); offKey(); };
    },
  };
}
```

`flow` ist die öffentliche Instanz, `ctx` der `FlowContext` mit den Erweiterungspunkten. Neue Features hängen sich
dort ein, statt den Kern zu ändern:

| Erweiterungspunkt | Zweck |
|---|---|
| `ctx.pointer.register(gesture)` | Gesten auf `handle`, `node`, `edge`, `pane` mit Priorität (höher gewinnt; Pan hat 0). `onTap` für Klick, Doppelklick, Kontextmenü; `registerPinch` |
| `ctx.gestures.register(g)` | Kurzform für Gesten im Leeren (Box-Select) |
| `ctx.dragModifiers` | verändern die Zielposition beim Drag (Snap, Helper Lines) |
| `ctx.connectionValidators` | Kette von Prüfungen, `boolean` oder `{ ok, reason }` |
| `ctx.edgeDecorators` / `ctx.handleDecorators` | Klassen und Stil pro Edge bzw. Handle (Farben, Pin-Formen) |
| `ctx.keymap.register(key, handler)` | Tasten wie `'Mod+c'`, `'Shift+ArrowLeft'`, `'Escape'`; `true` heißt behandelt. Läuft nur mit Fokus im Editor und nicht in Eingabefeldern |
| `ctx.viewportApi` | Viewport-Operationen (Zoom, Fit View), ersetzbar |
| `ctx.layers` | DOM-Schichten; `ctx.layers.ui` ist unbewegt (Controls, MiniMap, Menüs) |
| `ctx.emit`, `ctx.announce(text)` | Events auslösen, Text für die Screenreader-Live-Region |
| `ctx.measureNode(id)` | Node nach Layoutänderung neu vermessen |

Regeln für Plugins im Repo: Ordner `src/plugins/<name>/index.ts` (der Build findet ihn selbst), Styles in
`<name>.css` mit `--flowit-*`-Tokens, Klassen `flowit-*`, kein `innerHTML`, Dokumentänderungen immer als Changes
über `flow.applyChanges` (so sehen History und Persistenz sie). Eigene Plugins außerhalb des Repos brauchen nur
das Objekt oben.
