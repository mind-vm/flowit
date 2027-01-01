# Flowit

Framework-freier, node-basierter Graph-Editor für das Web – im Stil von React Flow, mit Blueprint-Modus
(Exec-Pins, typisierte Daten-Pins mit Farben). Optisch passend zu [Tabler](https://tabler.io)
(CSS-Variablen `--tblr-*`, Light/Dark), läuft aber auch ohne.

- Einbindung ohne Build: `<link rel="stylesheet" href="flowit.css">` + `<script src="flowit.iife.js">` (`window.Flowit`), oder als ES-Modul
- Nodes sind HTML-Elemente, Edges SVG; Pan/Zoom/Pinch, Drag, Verbinden, Selektion, JSON in/out, Undo/Redo
- Plugins: Controls, MiniMap, Box-Select, Helper Lines, Node-Toolbar, Node-Resizer, Copy/Paste, Kontextmenü, History, Blueprint (mit Suchmenü und Reroute), LOD (Detailstufen), Kommentar-Rahmen
- Große Flows: Viewport-Culling (automatisch ab 1.000 Nodes) und Spatial Index, 10.000 Nodes / 10.000 Edges flüssig ([Performance](docs/performance.md))
- Web Component `<flowit-editor>` für Go/templ- und htmx-Apps
- Einzige Runtime-Abhängigkeit: `@preact/signals-core`. Größenbudget (gzip, `scripts/size.mjs`): Core-ESM ≤ 33 kB, Core-IIFE ≤ 34 kB, IIFE gesamt ≤ 96 kB, CSS ≤ 8 kB, je Plugin-Datei ≤ 6 kB (Blueprint 9 kB, Format 10 kB, Layout und Export 7 kB)

![Gesamtdemo, Light](docs/screenshots/p16/full-desktop-light.png)

| Dark | Handy |
|---|---|
| ![Gesamtdemo, Dark](docs/screenshots/p16/full-desktop-dark.png) | ![Gesamtdemo auf dem Handy](docs/screenshots/p16/full-mobile-light.png) |

## Demos

`npm run dev` startet die Demos (Port per `FLOWIT_PORT`, Default 5317): Übersicht unter `/examples/`,
die **Gesamtdemo** (Tabler-Seite mit Palette, Editor, Inspector, Speichern/Laden, Standard- und Blueprint-Modus)
unter `/examples/full/` (jetzt mit Kommentar-Rahmen, Suchmenü im Blueprint-Modus und Detailstufen). Neu in 0.2.0:
`blueprint-comfort` (Suchmenü, Reroute, Kommentar-Rahmen) und die Stress-Demo mit 10.000 Nodes, Culling und LOD
(`/examples/stress/?nodes=10000&edges=10000&lod=1`).
Neu (noch nicht veröffentlicht): `traffic` (bewegte Punkte und Strichstärke nach gemessener Menge, Plugins `edge-traffic`
und `edge-width`, Thema für shadcn/ui).
Neu in 0.11.0: Netzwerk-Layout und Floating Edges sind eigene Plugins (`network-layout`, `floating-edges`), siehe
CHANGELOG (Umstieg).
Neu in 0.10.0: `network.frameGap`, eigener Abstand zwischen Rahmen im Netzwerk-Layout.
Neu in 0.9.0: `network` ordnet kleine Rahmen (Mensch und Agent) kompakt an (`network.frameLayout`).
Neu in 0.8.0: `network` (Netzwerk „wer spricht mit wem“: Floating Edges, `layout({ algorithm: 'force' | 'circular' })`,
Rahmen je Mitglied), `edge-labels` (Inhalt an Kanten), `edge-actions` (Schritt auf der Kante einfügen), `hidden`
(Ausblenden), `frames` (Rahmen einklappen) und `bounds` (Viewport-Grenze, Ziehgriff).
Neu in 0.7.0: `workflow-blueprint` (Rechnungsfreigabe aus thinking-core: Felder mit Ausgangswert, Änderungsmarke und
Sperre, Pin-Beschreibungen), `workflow-blueprint/readonly.html` (Nur-Lese-Ansicht mit änderbaren Werten,
`valuesInReadonly`, `layout({ allowReadonly })`), `workflow-blueprint/frames.html` (Abschnitte als Kommentar-Rahmen per
`parentId`, `layout({ frameFlow: 'TB' })`) und `workflow-blueprint/compact.html` (kompakte Nodes ohne Kopf).
Neu in 0.6.0: Schleifen-Nodes in `runner/?flow=loop` (`loop.for-each`, `loop.while`, Palette mit Vorlagen), `pipeline`
führt den Unter-Flow in der Engine über `resolve` aus (Status je Ebene, Einzelschritt im Unter-Flow) und läuft mit
`?server=http://localhost:8787&transport=websocket|sse` auch gegen den Go-Beispielserver.
Neu in 0.5.0: `runner/go.html` (Runner gegen den Go-Beispielserver per SSE, SSE mit POST-Start und WebSocket).
Neu in 0.4.0: `pipeline` (Subflows, Runner, Status, Export zusammen), `subflows` und `runner`.
Neu in 0.3.0: `reconnect` (Edges umhängen), `routing`
(rechtwinklige Edges, die Nodes ausweichen) und `export` (SVG/PNG).
Die Demo **Pipeline** (`/examples/pipeline/`) zeigt Etappe 3 im Zusammenspiel: eine Datenpipeline als Blueprint mit
Unter-Flow (`subflows`, Breadcrumb), Ausführen, Schritt und Stopp über `runner` und die Referenz-Engine (die den
Unter-Flow über `resolve` selbst ausführt; Status je Ebene), Status und laufende Kanten, Fehler mit nachgelagert
übersprungenen Nodes, orthogonales Routing, Umhängen mit Suchmenü, Undo/Redo und Export als SVG/PNG mit Status.

## App: React, Tailwind/shadcn, Go-Server über Connect RPC

Unter `web/` liegt eine Anwendung um Flowit: Flows auf dem Server speichern, im Editor bearbeiten (Palette, Fläche,
Eigenschaften, Autospeichern) und Blueprints auf der Go-Engine ausführen (Einzelschritt, Stopp, Laufprotokoll).
Oberfläche mit Vite, React, TanStack Router, Tailwind und shadcn/ui; Server `go/server` mit Connect RPC
(`proto/flowit/v1/flowit.proto`). Die Bibliothek bleibt framework-frei, der React-Adapter `web/react`
(`<Flowit>`, Hooks, React-Node-Typen, Connect-Transport für `runner`) baut darauf auf.

```sh
npm ci && npm run build && (cd web && npm ci)
go run ./go/server/cmd/flowit-server     # API auf 127.0.0.1:8788
(cd web && npm run dev)                  # App auf http://localhost:5318
```

Plan, Entscheidungen FL-97..FL-102 und nächste Schritte: [`docs/plan-etappe7.md`](docs/plan-etappe7.md).

## Schnellstart

Ohne Build, mit dem IIFE-Bundle:

```html
<link rel="stylesheet" href="flowit.css" />
<div id="canvas" style="height: 420px"></div>
<script src="flowit.iife.js"></script>
<script>
  const { createFlow, plugins } = window.Flowit;
  const flow = createFlow(document.getElementById('canvas'), {
    fitView: true,
    nodes: [
      { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      { id: 'b', type: 'default', position: { x: 240, y: 60 }, data: { label: 'Ende' } },
    ],
    edges: [{ id: 'e1', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
    plugins: [plugins.controls.controls(), plugins.minimap.minimap()],
  });
  flow.on('changes', ({ changes, origin }) => console.log(origin, changes));
</script>
```

Der Container braucht eine Höhe. Der Editor füllt ihn aus. Tabler-CSS ist optional; mit Tabler übernimmt Flowit
Farben, Radien und Schrift, ohne Tabler greifen die eingebauten Fallbacks ([Theming](docs/theming.md)).

Als ES-Modul (npm, mit Bundler oder Import Map):

```js
import '@mind-vm/flowit/css';
import { createFlow, controls, minimap, blueprint } from '@mind-vm/flowit';
```

Im ESM-Bundle stehen die Plugins als benannte Exporte (tree-shakebar), im IIFE unter `Flowit.plugins.<name>`
(`boxSelect`, `helperLines`, `nodeToolbar`, `nodeResizer`, `contextMenu`, `clipboard`, `history`, …).

Als Web Component, reines HTML:

```html
<form>
  <flowit-editor name="flow" fit-view>
    <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
  </flowit-editor>
</form>
```

Mit `plugins="controls minimap history clipboard context-menu"` und `height="480px"` lässt sich der Editor ohne
JavaScript ausstatten; die Sprache der Oberfläche folgt `<html lang>` (Default Englisch, `de` für Deutsch), siehe
[docs/api.md](docs/api.md).

## Paketname und Ausgaben

`package.json` nennt das Paket vorläufig `@mind-vm/flowit` und ist `private`; ob und wann veröffentlicht wird,
entscheidet der Benutzer. `npm run build` erzeugt `dist/flowit.js` (ESM), `dist/flowit.iife.js`,
`dist/flowit.css`, `dist/themes/` (Themen, z. B. für shadcn/ui) und `dist/types/` (`.d.ts`).

## Laden: eine Datei oder Core + Plugins

`dist/flowit.iife.js` enthält alles. Für Seiten, die nur laden sollen, was sie brauchen, gibt es
`dist/flowit.core.iife.js` plus `dist/plugins/<name>.iife.js`; `Flowit.loadPlugins([...])` und das Attribut
`plugins` der Web Component laden fehlende Plugins nach (Nonce, SRI). Siehe [`docs/loading.md`](docs/loading.md).

## Release-Dateien

`npm run release:pack` baut und legt unter `release/<version>/` das npm-Archiv `flowit-<version>.tgz`,
`flowit.js`, `flowit.iife.js`, `flowit.core.iife.js`, `plugins/*.iife.js` (auch als `plugins.tgz`), `flowit.css`, `themes/*.css`,
`types.tgz`, `integrity.txt` und `integrity.json` (SHA-384 im SRI-Format für alle JS- und CSS-Dateien) ab, zum Hochladen als GitHub-Release-Assets. Es wird nichts veröffentlicht.

## Dokumentation

| Thema | Datei |
|---|---|
| API: `createFlow`, Flow-Instanz, Events, Changes, JSON | [`docs/api.md`](docs/api.md) |
| Theming: Tokens, Tabler, shadcn/ui, ohne Tabler, Dark Mode | [`docs/theming.md`](docs/theming.md) |
| Blueprint-Modus: Pin-Typen, Kompatibilität, Node-Daten | [`docs/blueprint.md`](docs/blueprint.md) |
| Plugins nutzen und schreiben, Erweiterungspunkte | [`docs/plugins.md`](docs/plugins.md) |
| Sicherheit: XSS bei Render-Funktionen, CSP | [`docs/security.md`](docs/security.md) |
| Laden: eine Datei, Core + Plugins, dynamisch (CSP, SRI) | [`docs/loading.md`](docs/loading.md) |
| Einbindung in Go/templ-Apps mit tabler-templ | [`docs/templ.md`](docs/templ.md) |
| Flows ausführen: Runner, Laufprotokoll, Go-Engine auf dem Server | [`docs/runner.md`](docs/runner.md), [`docs/go-engine.md`](docs/go-engine.md) |
| React-App, Adapter, Go-Server mit Connect RPC | [`docs/plan-etappe7.md`](docs/plan-etappe7.md) |
| Konzept und Plan | [`docs/fachkonzept.md`](docs/fachkonzept.md), [`docs/plan.md`](docs/plan.md) |
| Agenten: Referenz und Skill | [`llms.txt`](llms.txt), [`llms-full.txt`](llms-full.txt), [`skills/flowit/`](skills/flowit/SKILL.md) |
| Änderungen | [`CHANGELOG.md`](CHANGELOG.md) |

Die Code-Beispiele der Doku entsprechen den Demos unter `examples/` (Verweise in den Dokumenten); die
Demos laufen in `tests/e2e/examples.spec.ts` in Light und Dark ohne Konsolenfehler.

## For coding agents

- [`llms.txt`](llms.txt): index in the [llmstxt.org](https://llmstxt.org) format with links to every doc.
- [`llms-full.txt`](llms-full.txt): the whole API on one page (loading, options, node types, FlowJSON, events, plugins, web
  component, theming, performance, common mistakes). Read it before writing code.
- [`skills/flowit/`](skills/flowit/SKILL.md): a skill (`SKILL.md` plus [recipes](skills/flowit/reference/recipes.md)) that
  decides when and how to integrate Flowit and ends with a checklist. Copy the folder into `.claude/skills/` of the project
  that uses Flowit. The recipes run as a page in `examples/agent-recipes/`.

## Entwicklung

```sh
npm ci
npm run dev      # Build-Watch + Vite, Demos unter /examples/
npm run check    # Build, Biome, tsc, Vitest, Größenbudget
npm run e2e      # Playwright (Chromium)
```

Doku-Screenshots entstehen nur mit `FLOWIT_DOC_SHOTS=1 npm run e2e`; ein normaler Lauf schreibt nichts ins Repo.
Arbeitsweise und Regeln: [`CLAUDE.md`](CLAUDE.md).

## Lizenz

[MIT](LICENSE), Copyright 2026 mind-vm.
