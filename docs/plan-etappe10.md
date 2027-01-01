# Plan Etappe 10: Live-Ansichten (Verkehr auf Kanten, Strichstärke, shadcn-Thema)

**Stand:** 01.01.2027 · Fortsetzung von [`plan-etappe9.md`](plan-etappe9.md) (FL-109..FL-113, P75..P79). Regeln,
Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten unverändert; dieses Dokument ergänzt Entscheidungen
FL-114.. und den PR-Schnitt P80..

Anlass: Apps zeigen mit Flowit Systeme im Betrieb. Dafür fehlten zwei Dinge: gemessener Verkehr auf einer Kante
(Bewegung und Menge), laufend aktualisiert, ohne das Dokument zu ändern, und ein fertiges Thema für Apps mit shadcn/ui,
das bisher jede App selbst als CSS-Brücke schrieb. Grundsatz: **Bewegung gibt es nur, wo Verkehr gemessen wird.**

---

## 1. Entscheidungen FL-114..FL-116

| Nr. | Entscheidung |
|---|---|
| FL-114 | **Plugin `edge-traffic`: Punkte aus einer Rate.** `edgeTraffic({ speed, maxPerEdge, maxDots })`, API `setRate`, `setRates(rates, { replace })`, `getRate`, `pulse`, `clear`. Die Rate (Ereignisse je Sekunde) bestimmt den Abstand der Punkte, die Geschwindigkeit ist fest. Rate 0 nimmt die Punkte sofort weg; nur Impulse laufen zu Ende, weil jeder für ein echtes Ereignis steht. Deckel je Kante (12) und im Flow (600): darüber entstehen Punkte gleichmäßig seltener. Reiner Laufzeitzustand wie `status`: keine Changes, kein Undo, nicht im FlowJSON, nicht im Export. Zeichnung: ein zusätzlicher Pfad je Kante mit demselben `d`, die Punkte sind Striche der Länge 0 mit runden Enden (`stroke-dasharray`); eine rAF-Schleife für alle Kanten, die ohne Arbeit endet. Sie steht im verborgenen Tab, bei LOD `far` und bei `prefers-reduced-motion`. |
| FL-115 | **Plugin `edge-width`: Strichstärke je Kante.** `edgeWidth()`, API `setWidth`, `setWidths(widths, { replace })`, `getWidth`, `clear` (px). Je Kante ein Signal, ein `EdgeDecorator` setzt `--flowit-edge-width` an der Kante: nur die geänderte Kante zeichnet neu. Die Umrechnung von Menge in px bleibt Sache der App. |
| FL-116 | **Themen als eigene Dateien.** `src/themes/<name>.css` → `dist/themes/<name>.css`, Export `@mind-vm/flowit/themes/<name>.css`, zusätzlich zu `flowit.css` zu laden (FL-04 bleibt: eine CSS-Datei für Kern und Plugins). Erstes Thema `shadcn`: zeigt die `--tblr-*`-Variablen auf die shadcn-Variablen, hell und unter `.dark`. Gesetzt an `.flowit`, nicht an `:root`: Seiten, die auch Tabler nutzen, bleiben unberührt, und `.dark` an einem beliebigen Vorfahren wirkt. |

Beide Plugins sind nur per JavaScript nutzbar (kein Token der Web Component): Ohne laufende API-Aufrufe zeigen sie nichts,
und der Core bleibt unverändert.

---

## 2. PR-Schnitt

| PR | Inhalt | Dateien (Schwerpunkt) | Tests |
|---|---|---|---|
| P80 | `edge-traffic` (FL-114), `edge-width` (FL-115), Thema `shadcn` (FL-116), Demo `traffic` | `plugins/edge-traffic/`, `plugins/edge-width/`, `themes/shadcn.css`, `scripts/build.mjs`, `scripts/release.mjs`, `scripts/size.mjs`, `package.json`, `examples/traffic/`, Doku | Unit Rate, Deckel, Impuls, Pfadwechsel, Tab, reduzierte Bewegung, LOD, Breiten; E2E Demo hell/dunkel, Ziehen, Pan/Zoom; Perf 200 Kanten |

---

## 3. Größenbudget

Gemessen in P80 (gzip): `edge-traffic` 1,98 kB und `edge-width` 0,84 kB (Budget je 6 kB), Thema `shadcn` 0,70 kB
(neues Budget 1 kB), CSS 7,43 → 7,53 kB (Budget 8). Core-ESM bleibt bei 32,57 kB. Die IIFE gesamt bündelt alle Plugins und
wächst von 95,57 auf 97,44 kB; ihr Budget steigt von 96 auf 98 kB.

---

## 4. Abweichungen und Messungen in P80

- **Strichmuster statt Kreise oder Canvas:** Kreise je Punkt bräuchten `getPointAtLength` je Punkt und Frame, ein Canvas
  müsste Viewport, Auflösung, Farben und Culling selbst nachbilden. Das Strichmuster braucht je Kante zwei Attribute,
  egal wie viele Punkte sie trägt, und die Länge nur bei einem neuen Pfad.
- **Eigene Ebene für die Kanten:** Ohne sie malte jeder Frame auch alle Nodes neu (200 Kanten, Software-Rendering,
  ausgelasteter Rechner: etwa 45 Bilder je Sekunde). `.flowit-edges.is-traffic { will-change: opacity }` ab dem ersten
  Punkt: 60. `will-change: transform` wäre beim Zoomen unscharf.
- **Punkte liegen in der Gruppe ihrer Kante:** An Kreuzungen kann eine später gezeichnete Kante einen Punkt verdecken.
  Dafür gelten Farbe, Breite und Sichtbarkeit der Kante ohne weiteren Code.
- **Kante außerhalb des Sichtbereichs (Culling):** Ihre Punkte entfallen; kommt sie zurück, füllt sie sich neu.
