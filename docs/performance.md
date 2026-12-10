# Performance

Ziel (Fachkonzept Kap. 8): Pan und Zoom bei 2.000 Nodes / 2.000 Edges ohne Long Task über 50 ms. Gemessen wird mit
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

## Ausblick: Culling

Pan und Zoom brauchen bei 2.000 Nodes kein Culling mehr. Es wird ab etwa 3.000 Nodes nötig:

- Hover-Hit-Testing kostet ~10 ms je Mousemove bei 2.000 und ~21 ms bei 5.000 Nodes (jeder Node ist als
  positioniertes Element ein eigener PaintLayer, Kosten O(n); nicht der `transform`: mit `left/top` bleibt es gleich,
  Mess-Spike in [plan-etappe2.md](plan-etappe2.md) 1.1),
- `ResizeObserver` über alle Nodes (~0,8 ms je Frame) und
- die Ladezeit bei 5.000 Nodes (mehrere Tasks von 4–5 s).

Geplant ist Viewport-Culling mit Spatial Index und Detailstufen (Etappe 2, siehe
[plan-etappe2.md](plan-etappe2.md), FL-31..FL-38).
