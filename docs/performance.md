# Performance

Ziel (Fachkonzept Kap. 8): Pan und Zoom bei 2.000 Nodes / 2.000 Edges ohne Long Task über 50 ms; ab 0.2.0 auch 10.000 / 10.000 (Kapitel „Etappe 2“). Gemessen wird mit
`tests/e2e/perf.spec.ts` gegen die Stress-Demo (`/examples/stress/?nodes=2000&edges=2000`, `&tabler=0` ohne Tabler).

## Befund (P18)

Das Ruckeln kam weder vom Rendern noch vom Script (Effects ~1,6 ms pro Frame), sondern von der **Style-Neuberechnung
über den ganzen Teilbaum** (rund 20.000 Elemente) in jedem Frame. Tabler enthält Selektoren wie
`:not(:is([style*=background]))` und `[class*=" bg-"]` an einer Stelle, die nicht ganz rechts im Selektor steht. Bei
solchen Selektoren invalidiert Blink bei **jeder** Änderung von `style` oder `class` an einem Element den kompletten
Teilbaum darunter. Betroffen waren:

- `style.transform` an `.flowit-viewport` (pro Frame, ~110–130 ms Recalc),
- die Klasse `is-panning` an `.flowit` (einmal je Geste, ~120–150 ms) und die Regel `.flowit.is-panning *`
  (auch ohne Tabler 75–106 ms),
- `is-connecting`, `is-bp-connecting`, `is-bp-exec` und die geerbte Variable `--flowit-bp-line` am Root (einmal je Geste).

Behebung:

1. Der Viewport-Transform wird per Web Animations API gesetzt (pausierte Animation mit zwei gleichen Keyframes,
   `setKeyframes` pro Änderung) statt über das `style`-Attribut. Fallback auf `style.transform`, wenn
   `Element.animate` fehlt. CSP-neutral, kein `<style>`. Nie `commitStyles()` verwenden.
2. Der Pan-Zustand liegt am Overlay (`.flowit-overlay.is-panning`) und dient zugleich als Shield mit Cursor.
3. Zustände des Verbindens (`is-connecting`, `is-bp-connecting`, `is-bp-exec`, `--flowit-bp-line`) liegen am Overlay.
   Der Cursor kommt von `.flowit-handle` selbst (crosshair, ungültig: not-allowed).

Alternativen, die verworfen wurden: `will-change: transform` (nach dem Fix kein Gewinn, Risiko unscharfer Schrift),
`contain` auf den Layern (kein Effekt auf den Recalc), Constructable Stylesheet (voller Baumlauf, grenzwertig zur
CSP-Regel).

### Zahlen (2.000 Nodes / 2.000 Edges, Headless Chromium mit Software-Rendering, 61 Mausbewegungen bzw. 60 Wheel-Events)

| Geste | Tabler | Frame Mittel vorher → nachher | Long Tasks vorher → nachher | Dauer der Geste vorher → nachher |
|---|---|---|---|---|
| Pan | mit | 63 ms → 16,7 ms | 62 (max 287–339 ms) → 0 | 9,0 s → 1,05 s |
| Pan | ohne | 17,5 ms → 16,7 ms | 2 (max 77–85 ms) → 0 | 2,2 s → 1,04 s |
| Wheel-Zoom | mit | 60–62 ms → 16,7 ms | 59 (max 326–529 ms) → 0 | 8,4–8,9 s → 2,0–2,4 s |
| Wheel-Zoom | ohne | 16,8–17,6 ms → 16,7–17 ms | 0–2 (max 65 ms) → 0–1 (max 56 ms, unter Last) | 2,1–2,5 s → 2,0–2,5 s |
| Hover (ohne Taste) | mit | 18,5 ms → 17,3 ms | 0 → 0 | 1,2 s → 1,1 s |
| Drag eines Nodes | mit | 17,3 ms → 16,7 ms | 0–1 (max 73 ms) → 0 | 1,7 s → 1,8 s |
| Verbinden (Start bis Ende) | mit | – | 2 je Geste (max 280, 164 ms) → 0–2 (max 56 ms) | – |
| Verbinden | ohne | – | 2 je Geste (max 161, 87 ms) → 0 | – |

Hover und Drag waren nie das Problem; sie stehen zum Vergleich da. „Dauer“ ist die Zeit der `mouse.move`/`wheel`-Aufrufe
(Playwright wartet auf den Input-Ack) und ein guter Proxy für die Last des Main-Threads.

## Faustregel für Plugin-Autoren

**Während Gesten nie `class` oder `style` an `.flowit` oder `.flowit-viewport` ändern.** Zustände gehören auf
Overlay, Node oder Edge, Cursor auf das jeweilige Element. Das gilt auch für geerbte Custom Properties am Root und für
`document.body`. Der Viewport-Transform läuft über `flow.setViewport`; wer den Transform lesen will, nimmt
`flow.getViewport()` (oder `getComputedStyle(viewport).transform`), nicht `viewport.style.transform`, das leer ist.
Mit Tabler kostet jede solche Änderung bei 2.000 Nodes 110–260 ms. Ob eine Änderung teuer ist, zeigt eine Messung mit
erzwungenem Recalc (`el.classList.toggle(...)`, danach `document.body.offsetHeight`).

## Etappe 2: Culling, Spatial Index, LOD (0.2.0)

Ziel: 10.000 Nodes / 10.000 Edges flüssig (FL-38). Gemessen mit der Stress-Demo
(`/examples/stress/?nodes=10000&edges=10000&lod=1`, Parameter `culling=0|1|auto`, `minimap=1`, `boxselect=1`,
`tabler=0`) und den Specs `tests/e2e/{perf,perf-plugins,culling,lod}.spec.ts`.

**Befund (Mess-Spike, [plan-etappe2.md](plan-etappe2.md) 1.1):** Hover-Hit-Testing, Layerize und Paint wachsen linear
mit der Zahl der gemounteten Elemente (jeder Node ist ein PaintLayer). Pan, Zoom und Drag kosten nichts mehr, seit
P18 den Transform per Web Animations API setzt; teuer blieb alles, was alle Nodes anfasst.

**Was 0.2.0 ändert:**

- **Culling** (`culling: 'auto'`, ab 1.000 Nodes; `false` bzw. `culling="off"` schaltet ab): Nodes werden erst
  gerendert, wenn sie sichtbar werden. Verlassen sie den Sichtbereich, bekommen sie `hidden`; ein LRU (`maxHidden`)
  baut die ältesten ab. Edges sind gemountet, wenn ihr Index-Rechteck den Sichtbereich schneidet; ihre Endpunkt-Nodes
  werden mitgemountet. Selektierte, fokussierte, gezogene Nodes und der Start einer Verbindung werden nie gecullt.
  Überhang `overscan` 0,1 Viewports je Seite, Hysterese beim Verstecken, höchstens `mountsPerFrame` (150) neue Nodes
  je Frame (gestückelter Erstaufbau).
- **Spatial Index** (festes Raster, Zelle 256 Flow-px) für Nodes und Edges: MiniMap, Box-Select, Helper Lines und
  Hit-Tests fragen den Index statt das DOM oder alle Nodes.
- **Plugin `lod`** (opt-in): `simple` unter Zoom 0,6 (nur Titel, keine Handles/Labels/Schatten), `far` unter 0,3
  (reine Übersicht: ein SVG mit Sammelpfaden; Pan, Zoom, Auswahl und Box-Select, kein Drag/Verbinden).

### Zahlen Etappe 2 (10.000 Nodes / 10.000 Edges, Tabler, headless Chromium mit Software-Rendering)

| Messung | Ziel (FL-38) | Ergebnis | Quelle |
|---|---|---|---|
| Erstaufbau (`createFlow` bis `rendered`) | < 2 s | 0,35–1,5 s | P23 |
| Pan, 61 Bewegungen | kein Long Task > 50 ms | 0 Long Tasks, Frame max 16,8–33 ms | P23 |
| Wheel-Zoom, 60 Events | kein Long Task > 50 ms | bester Lauf 0, unter Parallellast einmal 53 ms | P23 |
| Hover (ohne Taste) | ≤ 5 ms `TaskDuration` je Bewegung | 1,6 / 1,7 / 3,5 ms (vorher 62,7 ms) | P23 |
| Node-Drag | kein Long Task > 50 ms | 0 | P23 |
| Gemountete Nodes | ≤ 3× sichtbare (inkl. Edge-Endpunkte) | 1,9× bei Zoom 0,5; 2,5× bei Zoom 1 | P23 |
| Wheel-Zoom 1 → 0,1 → 1,6 mit `lod`, 80 Events | kein Long Task > 50 ms | bester Lauf 0, ein Lauf 55 ms | P26 |
| Pan bei Zoom 0,4 (`simple`) / 0,15 (`far`) | kein Long Task > 50 ms | 0 Long Tasks, Frame 16,7 ms | P26 |
| HTML-Nodes bei Zoom 0,15 (`far`) | ≤ 50 | 0 | P26 |
| Stufenwechsel `lod` mit Culling (ca. 100 gemountet) | – | 23–41 ms | P26 |
| MiniMap-Pan, `ScriptDuration` je Bewegung | ≤ 2 ms | 0,7–0,8 ms | P25 |
| Box-Select über 1.120 Nodes, Plugin-Skript je Bewegung | ≤ 15 ms | 9,6 ms | P25 |
| Drag mit Helper Lines | kein Long Task > 50 ms | 0 | P25 |

Die Perf-Specs sind unter Parallellast flaky; sie laufen deshalb im eigenen Playwright-Projekt `perf` seriell (`npm run e2e`, siehe CLAUDE.md; Wheel-Zoom: bester von zwei Läufen). Die 2.000er-Specs aus P9/P18 bleiben unverändert grün.

### Bekannte Grenzen

- **Box-Select von mehr als 1.000 Nodes:** einmalig ca. 80 ms (Long Task 79–86 ms) beim Wechsel des
  Selektionszustands der gemounteten Nodes (Style und Paint, Core, nicht das Plugin; das Skript kostet ca. 10 ms je
  Bewegung). Kein Dauerproblem, nur der Moment, in dem die Auswahl gesetzt wird.
- **`lod`-Stufenwechsel ohne Culling:** Mit `culling: false` und 2.000 gemounteten Nodes (Tabler) kostet ein Wechsel
  einmalig am Gestenende 226 ms (full → simple) bis 647 ms (far → full); simple → full 434 ms, full → far 395 ms.
  Mit Culling (ca. 100 gemountete Nodes) sind es 23–41 ms. Wer `lod` bei großen Flows nutzt, lässt Culling an.
- **`setStatuses` ohne Culling:** Das Plugin `status` auf 1.000 gleichzeitig sichtbaren Nodes ohne Culling (`culling: false`): einmalig 500 bis 700 ms Paint beim ersten Setzen (das Skript kostet 10 bis 30 ms). Mit Culling (Default ab 1.000 Nodes) sind nur die sichtbaren Nodes gemountet.
- **Gepinnte Nodes in `far`:** Die Auswahl bleibt gemountet (unsichtbar); eine Box-Auswahl von 1.000+ Nodes in `far`
  hält so viele DOM-Nodes.
- **Culling und DOM-Zugriff:** Hosts, die Node-Elemente per `querySelector` abfragen, finden nur gemountete Nodes
  (`ctx.culling.mounted`, `flow.ensureVisible(id)` mountet gezielt).
- **`ResizeObserver`:** Messungen laufen im nächsten Frame (siehe unten); ein Node ist nach dem Mounten einen Frame
  lang mit Schätzgröße im Index.

### Empfehlung

- Bis ca. 1.000 Nodes: nichts tun, Culling bleibt aus.
- Ab 1.000 Nodes: Standard (`culling: 'auto'`); mit Übersicht (`lod()`) und MiniMap bleiben auch 10.000/10.000
  bedienbar. `estimatedNodeSize` setzen, wenn Nodes deutlich von 150×40 abweichen (genauere Culling-Rechtecke vor der
  ersten Messung).
- Eigene Node-Typen: `NodeType.destroy` für Aufräumen implementieren, weil das LRU versteckte Nodes abbaut; Zustand
  gehört in `data`, nicht ins DOM.

## Faustregel für Plugin-Autoren: Geometrie

**Plugins fragen Geometrie über `ctx.culling` (`nodeRect`, `nodes.query`, `edges.query`), nie über das DOM.**
Gecullte Nodes haben kein (sichtbares) Element; `ctx.culling.onMount(cb)` meldet Elemente, die ein Plugin nachträglich
dekorieren muss, `ctx.culling.pin(id)` hält einen Node gemountet.

### ResizeObserver-Warnung (behoben in 0.2.0)

„ResizeObserver loop completed with undelivered notifications“ (z. B. im Vite-Log bei `comment.spec`) kam daher, dass
der Observer-Callback die Messung samt Signal-Schreibzugriffen synchron ausführte: das Rendern änderte Größen
erneut, noch bevor der Browser alle Meldungen ausgeliefert hatte. `measure.ts` sammelt die Meldungen jetzt und misst
im nächsten `requestAnimationFrame`. Die E2E-Fixture meldet das Ereignis als Konsolenfehler.

## Verkehr auf Kanten (`edge-traffic`)

Gemessen mit `tests/e2e/perf-traffic.spec.ts` gegen `/examples/traffic/?edges=200`: 200 Kanten, 220 Nodes, rund 590
Punkte, alles sichtbar; Chrome headless mit Software-Rendering auf einem stark ausgelasteten Rechner, die Zahlen sind also
eher zu schlecht als zu gut.

| Messung | Ergebnis |
|---|---|
| Main-Thread je Frame (`TaskDuration`) | rund 3 ms (Grenze im Test 8 ms) |
| davon Skript | rund 0,6 ms |
| Bilder je Sekunde | 60 |
| Bilder je Sekunde ohne eigene Ebene für die Kanten | 44 bis 46 |

Ab dem ersten Punkt bekommt `.flowit-edges` deshalb `will-change: opacity` (Klasse `is-traffic`): Die Nodes werden nicht je
Frame neu gemalt, die Kanten selbst schon. Bei sehr vielen Kanten hilft Culling (`culling: true`), weil es die Zahl der
gezeichneten Kanten begrenzt.
