# Routing: rechtwinklige Edges, die Nodes ausweichen

Plugin `routing` (Etappe 3, P41, FL-65 bis FL-67). Es registriert den Edge-Type `orthogonal`: Pfade aus waagrechten und
senkrechten Segmenten, die um Nodes herumlaufen. Demo: `examples/routing/` (mit `?edges=1000` als Lastprobe).

```js
const { createFlow, plugins } = Flowit; // ESM: import { createFlow, routing } from '@mind-vm/flowit'
const flow = createFlow(el, {
  defaultEdgeType: 'orthogonal', // oder type: 'orthogonal' je Edge
  plugins: [plugins.routing.routing({ padding: 16, radius: 8 })],
  nodes,
  edges,
});
```

## Optionen

| Option | Default | Bedeutung |
|---|---|---|
| `padding` | `16` | Abstand zu Nodes in px; so weit verlässt die Edge den Handle zuerst in Seitenrichtung |
| `radius` | `8` | Eckenradius in px; `0` = eckig |
| `bendPenalty` | `24` | Kosten je Knick in px Weglänge; höher = weniger Knicke, dafür längere Wege |
| `spread` | `6` | Abstand paralleler Spuren in px; Edges im selben Kanal werden aufgefächert, `0` = aus |
| `name` | `'orthogonal'` | Name des Edge-Types |
| `maxObstacles` | `150` | mehr Nodes im Suchbereich einer Edge: `smoothstep` statt Routing (Rechenzeit) |

API am Plugin-Objekt: `refresh()` berechnet alle Pfade neu (gestückelt), z. B. wenn Nodes durch Inhalt gewachsen sind,
ohne dass ein Change lief; `pending` ist die Zahl wartender Neuberechnungen.

Optionen gelten je Installation. Zum Umschalten das Plugin deinstallieren (Rückgabe von `flow.use`) und neu installieren;
vorhandene Edges zeichnen beim Registrieren sofort neu. Nach dem Deinstallieren zeichnet `orthogonal` wie `smoothstep`.

## Web Component

Token `routing` im Attribut `plugins`, dazu `default-edge-type="orthogonal"` (oder `"type": "orthogonal"` je Edge im
JSON). Optionen per `data-plugin-options`. Die Reihenfolge ist egal: Das Plugin registriert den Edge-Type beim Aufbau,
vorhandene Edges zeichnen dann neu; mit der Core-Datei lädt das Element `plugins/routing.iife.js` vorher nach.

```html
<flowit-editor plugins="controls routing" default-edge-type="orthogonal">
  <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
  <script type="application/json" data-plugin-options>{ "routing": { "radius": 0, "padding": 20 } }</script>
</flowit-editor>
```

Die Plugin-API (`refresh()`, `pending`) steht am Element nicht bereit; wer sie braucht, legt das Plugin per JavaScript an
(`el.flow.use(routing())`, nach jedem Neuaufbau des Elements erneut) statt über das Token. Demo:
`examples/web-component/routing.html`.

## Verhalten

- **Weg:** Die Hindernisse (alle Nodes im Suchbereich um Quelle und Ziel, auch die beiden eigenen) werden um `padding`
  vergrößert. Aus ihren Kanten, den Austrittspunkten der Handles und der Mitte entsteht ein dünnes Gitter; A* sucht darauf
  den günstigsten Weg (Länge plus `bendPenalty` je Knick, Aufschlag auf belegten Segmenten). Läuft der Weg aus dem
  Suchbereich, wird mit größerem Bereich nachgerechnet. Ohne Weg (Ziel eingeschlossen) gilt `smoothstep`.
- **Label:** mittig auf dem längsten Segment.
- **Auffächern:** Eine Edge meidet die Segmente anderer sichtbarer Edges und nimmt eine Nebenspur im Abstand `spread`.
  Die Reihenfolge ist fest (nach Endpunkten), daher ist das Ergebnis nach einem Durchlauf stabil. Zwei Edges mit genau
  denselben Endpunkten (Koordinaten und Seiten) teilen sich einen Pfad: `EdgeType.path` kennt keine Edge-ID.
- **Ziehen:** Während eines Drags routen nur die Edges der gezogenen Nodes neu (ihre Endpunkte bewegen sich). Andere Edges
  bleiben auf ihrem bisherigen Pfad, auch wenn der gezogene Node sie gerade kreuzt. Nach dem Loslassen werden die
  betroffenen Edges im Leerlauf neu berechnet.
- **Neuberechnung:** Auslöser sind nicht-transiente Changes an Nodes (Ende eines Drags, Resize, Hinzufügen, Entfernen,
  Layout, Undo/Redo). Betroffen ist eine Edge, wenn der Node zu ihren Hindernissen gehörte oder jetzt in ihrem Suchbereich
  liegt. Größenänderungen ohne Change (Inhalt gewachsen) sieht das Plugin nicht: dann `refresh()` aufrufen.
- **LOD:** Bei Stufe `far` des Plugins `lod` gilt immer `smoothstep`; beim Hineinzoomen kommen die gerouteten Pfade aus
  dem Cache zurück.
- **Laufzeitzustand:** Pfade stehen nicht im FlowJSON; `toJSON()` speichert nur `type: 'orthogonal'`.

## Leistung (FL-67)

Ein Cache-Eintrag je Endpunkt-Schlüssel hält Pfad, Suchbereich und die IDs der umgangenen Nodes. Jeder Eintrag hat ein
Signal, das der Pfad-Computed der Edge mitliest; wird ein Eintrag neu berechnet und ändert sich das Ergebnis, weckt das
genau diese Edge. Treffer liefern dasselbe Ergebnisobjekt, daher zeichnet keine unbetroffene Edge neu.

Fehlende Einträge werden sofort geroutet, solange je Task 4 ms reichen (die Edges eines gezogenen Nodes); darüber gibt es
vorerst `smoothstep`, der Rest folgt per `requestIdleCallback` (sonst `setTimeout`) in Stücken von etwa 8 ms. Gemessen
(`tests/e2e/perf-routing.spec.ts`, 1.000 Edges über je ein Hindernis, alle gemountet): kein Long Task über 50 ms beim
ersten Routen, beim Neuberechnen aller Edges und beim Ziehen eines Hindernisses samt Neuberechnung danach, auch auf
langsameren CPUs (geprüft mit 4-facher CPU-Drosselung und auf einem ausgelasteten Linux-Server).

Ein einzelnes `route()` muss deutlich unter dem Stückbudget bleiben, denn die Zeit wird nur zwischen zwei Routings
geprüft. Deshalb trägt `route()` gesperrte Gitterstrecken vorab je Hindernis nur in dessen Rahmen ein und sucht belegte
Segmente (`taken`) je Linie statt in der ganzen Liste. Teuerster Fall der Lastprobe (Edge über 25 Zeilen, 75 Hindernisse,
gut 200 belegte Segmente): etwa 2 ms statt 25 ms.

Grenzen: sehr große Suchbereiche (lange Edges über viele Nodes) werden teurer; ab `maxObstacles` gilt `smoothstep`.
Ungenutzte Einträge (gecullte Edges) bleiben als begrenzter Vorrat im Cache, damit Pannen sie nicht neu routen muss.

## Eigene Edge-Types mit Routing

`routing` nutzt nur öffentliche Verträge: `flow.registerEdgeType(name, type)` und den Routing-Kontext, den der Store an
`EdgeType.path(p, ctx)` übergibt (`ctx.obstacles(rect)`, `ctx.nodeRect(id)`). Der Kontext ist nicht reaktiv; wer selbst
routet, muss wie hier auf `changes` hören und seine Pfade über ein eigenes Signal neu anstoßen. Die reine Funktion
`route()` liegt in `src/geometry/route.ts`.
