# Export: Flow als SVG oder PNG

Das Plugin `export` macht aus dem Flow ein Bild: ein echtes Vektor-SVG (ohne `foreignObject`) oder ein PNG, das aus
diesem SVG gerastert wird. Gedacht für Dokumentation, Berichte, Tickets und Vorschaubilder. Demo: `examples/export/`.

```js
const { exporter } = Flowit.plugins.export;
const flow = createFlow(el, { plugins: [exporter()] });

const svg = flow.toSVG();                       // SVGSVGElement
const text = flow.toSVGString({ theme: 'light' });
const png = await flow.toPNG({ scale: 2 });     // Blob (image/png)
await flow.download('flow.png');                // .svg am Namen speichert SVG
```

## API

Die Methoden stehen am Plugin-Objekt und, sobald das Plugin installiert ist, additiv am Flow (Typ `FlowWithExport`).
Ohne das Plugin gibt es sie nicht. Im IIFE heißt die Fabrik `Flowit.plugins.export.exporter`, im ESM `exporter`
(`export` ist in JavaScript ein reserviertes Wort).

| Methode | Ergebnis |
|---|---|
| `toSVG(opts?)` | `SVGSVGElement` mit `width`/`height` (Inhalt × `scale`) und `viewBox` in Flow-Koordinaten. Zum Einbetten oder Weiterbearbeiten. |
| `toSVGString(opts?)` | Dasselbe als Text (XML, mit `xmlns`). |
| `toPNG(opts?)` | `Promise<Blob>` (`image/png`), Größe = Inhalt × `scale` × `pixelRatio`. |
| `download(name?, opts?)` | Speichert eine Datei. Endet `name` auf `.svg`, ist es SVG, sonst PNG. Default `flow.png`. |

`exporter(defaults)` nimmt Default-Optionen; Optionen beim Aufruf überschreiben sie.

| Option | Default | Wirkung |
|---|---|---|
| `area` | `'all'` | `'all'`: alle Nodes. `'viewport'`: der sichtbare Ausschnitt. `'selection'`: ausgewählte Nodes und die Edges zwischen ihnen (ohne Auswahl: alle). |
| `padding` | `20` | Rand um den Inhalt in Flow-Pixeln (nicht bei `viewport`). |
| `scale` | `1` | Maßstab der Ausgabe. |
| `background` | `--flowit-bg` | CSS-Farbe (auch `var(--…)`) oder `false` für durchsichtig. |
| `theme` | `'current'` | `'light'` oder `'dark'` exportiert im anderen Theme, ohne den Editor umzuschalten. |
| `includeStatus` | `false` | Status aus dem Plugin `status` mitzeichnen: Rand in Statusfarbe, Punkt oben rechts, Edge-Status. |
| `pixelRatio` | `1` | Nur PNG: zusätzliche Pixeldichte, z. B. `window.devicePixelRatio`. |
| `maxPixels` | `64_000_000` | Nur PNG: Obergrenze Breite × Höhe; je Seite höchstens 16.384 px. Darüber wirft `toPNG` einen `RangeError`. |

## Was im SVG steht

- **Edges** übernehmen die Pfade des Editors (`EdgeState.path`, gleiche Edge-Typen), mit Pfeilspitzen (`<marker>`),
  Strichelung (animierte Edges, Blueprint-Konvertierung) und Labels (Rechteck plus Text).
- **Nodes** als Rechteck mit Rahmen, Radius und Titel (`data.label`, sonst `data.title`), einzeilig; zu lange Titel
  werden mit „…“ gekürzt. Handles in Handle-Farbe, verbundene gefüllt.
- **Blueprint-Nodes** (auch `subflow`, `subflow-input`, `subflow-output` des Plugins `subflows`): Kopf in der Node-Farbe
  mit Titel (`data.title`, sonst `data.label`), Pin-Beschriftungen aus den Handle-Definitionen des Node-Typs, Pins in
  Pinfarbe und Pinform (Kreis, Quadrat, Raute, Exec-Chevron). Icons, Untertitel und Inline-Felder fehlen. Kompakte
  Nodes (`data.compact`) ohne Kopf, mit Rand in der Node-Farbe und dem Titel groß in der Mitte.
- **Kommentar-Rahmen** (`comment`) hinter allem, mit Kopfzeile und Titel; **Reroute** als Punkt in Pinfarbe.
- Jedes Element trägt `data-node="<id>"` bzw. `data-edge="<id>"`; Farben, Linien und Schrift stehen als Attribute im
  SVG, es braucht kein Stylesheet. Texte sind Textknoten, Benutzerdaten werden nie als Markup eingefügt.

**Farben** kommen aus den berechneten `--flowit-*`-Tokens (und damit aus Tabler, wenn geladen): Der Export legt für
die Dauer des Aufrufs ein unsichtbares Mess-Element neben den Editor (gleiche Klassen wie im Editor, bei `theme:
'light'|'dark'` mit `data-bs-theme` und `color-scheme`) und liest es mit `getComputedStyle`. An `.flowit` und
`.flowit-viewport` ändert sich nichts. Farben stehen als Hex-Wert mit `fill-opacity`/`stroke-opacity` im SVG, auch wenn
das Theme `color-mix()` oder `light-dark()` verwendet.

**Culling:** Auch nicht gemountete Nodes kommen mit. Daten und Größen stammen aus dem Store (gemessen, sonst
`width`/`height`, sonst `estimatedNodeSize`); Handles eines nie gemessenen Nodes werden geschätzt (Seitenmitte bzw.
Blueprint-Pinzeilen); deren Pfad rechnet der Export mit dem Edge-Typ aus `ctx.edgeType` (auch per
`flow.registerEdgeType` registrierte, z. B. `orthogonal` aus `routing`).

## Eigene Node-Typen: `exportSVG`

Ohne Hook zeichnet der Export ein Rechteck mit Titel. Mit `exportSVG(node, api)` zeichnet der Typ seinen Inhalt selbst;
Koordinaten relativ zur linken oberen Ecke des Nodes, der Export verschiebt das Ergebnis an die Node-Position. Handles
zeichnet der Export weiterhin selbst.

```js
const nodeTypes = {
  metric: {
    render(node, el) { /* HTML im Editor */ },
    exportSVG(node, api) {
      const { width, height } = api.rect;
      return api.el('g', {},
        api.el('rect', { width, height, rx: 6, fill: api.token('--flowit-node-bg'), stroke: api.token('--flowit-accent') }),
        api.text(12, 22, node.data.name, { 'font-weight': 600 }),
        api.text(12, 42, `${node.data.value} ms`, { fill: api.token('--flowit-edge-color') }),
      );
    },
  },
};
```

- `api.el(tag, attrs, ...children)`: SVG-Element im SVG-Namespace (Strings werden Textknoten).
- `api.text(x, y, content, attrs?)`: `<text>` an der Grundlinie, mit Schriftgröße und Farbe des Themes.
- `api.token(name)`: berechneter Wert eines Tokens im exportierten Theme (deckende Farben als Hex, sonst der berechnete
  CSS-Wert; unbekannte Tokens `''`).
- `api.rect`: Rechteck des Nodes in Flow-Koordinaten.

Kein `foreignObject`, kein `innerHTML`. Das Plugin findet den Hook über `ctx.nodeType(name)` bei allen registrierten
Typen, egal ob aus `createFlow({ nodeTypes })` oder per `flow.registerNodeType` vor oder nach der Installation.

## PNG

`toPNG` lädt das SVG in ein `Image` und zeichnet es in ein `canvas` (`toBlob`). Weil das SVG kein `foreignObject` und
keine externen Bilder enthält, bleibt das Canvas sauber („tainted“ wird es nicht): `getImageData` und `toDataURL`
funktionieren, auch in Safari. Die Größe ist Inhalt × `scale` × `pixelRatio`; über 16.384 px je Seite oder `maxPixels`
insgesamt wirft `toPNG` einen `RangeError` (`[flowit] export: 30000x9000 px > Canvas-Grenze`). Für sehr große Flows
`scale` verkleinern oder `area: 'viewport'`/`'selection'` nehmen. iOS-Safari erlaubt nur etwa 16,7 Mio. Pixel; dort
`maxPixels: 16_777_216` setzen.

## Grenzen

- Schrift: Das Bild verwendet die Schriftfamilie des Themes. Webfonts, die nur die Seite lädt, kennt ein PNG nicht
  (`Image` lädt keine externen Ressourcen); es fällt auf die nächste Schrift der Liste zurück.
- Nodes sind vereinfacht: HTML-Inhalt eigener Typen (Formulare, Bilder, Icons) erscheint nur mit `exportSVG`.
  Mehrzeilige Titel werden einzeilig gekürzt. Ein pixelgenauer Schnappschuss über `foreignObject` ist bewusst nicht
  eingebaut (FL-64, Plan Etappe 3, Frage 5).
- Ohne Tabler auf einer dunklen Seite (`data-bs-theme="dark"` an `<html>`) greifen für `theme: 'light'` die
  Dark-Fallbacks von flowit, weil die Regel `[data-bs-theme="dark"] .flowit` auch das Mess-Element trifft. Mit Tabler
  ist das kein Problem.
- Der 10k-Flow (10.000 Nodes, 9.999 Edges, Culling aktiv) braucht für `toSVG` etwa 0,3 s (Chromium, Laptop), das SVG
  hat etwa 5,6 MB; das PNG dazu sprengt bei `scale: 1` die Canvas-Grenze.
## Web Component

Token `export` im Attribut `plugins`; die Methoden stehen am Element (wie beim Plugin `status`). Mit der Core-Datei lädt
das Element `plugins/export.iife.js` selbst nach. Default-Optionen per `data-plugin-options`:

```html
<flowit-editor plugins="controls export">
  <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
  <script type="application/json" data-plugin-options>{ "export": { "theme": "light", "padding": 32 } }</script>
</flowit-editor>
<script>
  const ed = document.querySelector('flowit-editor');
  ed.toSVG();                       // SVGSVGElement
  ed.toPNG({ scale: 2 }).then((blob) => { /* … */ });
  ed.download('flow.svg');
</script>
```

Ohne das Token liefern `toSVG`/`toSVGString` `undefined`, `toPNG`/`download` lehnen das Promise ab. Demo:
`examples/web-component/routing.html`.
