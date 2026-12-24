# Plan Etappe 9: Netzwerke (Floating Edges, Netzwerk-Layout)

**Stand:** 23.12.2026 · Fortsetzung von [`plan-etappe8.md`](plan-etappe8.md) (FL-103..FL-108, P68..P74). Regeln,
Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten unverändert; dieses Dokument ergänzt Entscheidungen
FL-109.. und den PR-Schnitt P75..

Anlass: Eine App (workit) zeigt Flowit nur lesend als Netzwerk „wer spricht mit wem“: Personen und Agenten als Nodes,
je Mitglied ein Rahmen, Nachrichten als gerichtete Kanten in beide Richtungen, viele Kanten zwischen denselben wenigen
Nodes. Dafür fehlten zwei Dinge: Kanten, die an den Nodes statt an Handles enden (React Flow: „floating edges“), und ein
Layout ohne Ebenen. Der Benutzer hat die Funktion und ein Release ausdrücklich angefordert.

---

## 1. Entscheidungen FL-109..FL-113

| Nr. | Entscheidung |
|---|---|
| FL-109 | **Floating Edges als Vertrag am Edge-Typ.** `EdgeType.floating?: boolean`: Der Store rechnet den Pfad dann aus den Rechtecken der (sichtbaren) Endpunkt-Nodes statt aus den Handles und reicht `sourceRect`, `targetRect` und `parallel: { index, count, lane, same, sameCount }` an `path(p, ctx)`; `sourceX/Y`, `targetX/Y` sind die Mitten. Jeder Pfad bekommt außerdem `source`/`target` (Node-IDs). Gemessene Handles braucht die Kante nicht. `parallel` zählt alle nicht verborgenen Kanten desselben ungeordneten Paars, geordnet nach Edge-ID; der Pfad liest dafür `edgeIds` (nur bei `floating`-Typen, andere Kanten zahlen nichts). Eingebaut: `floating` (gerade, parallele als Bögen), `floating-curved` (`curvature: 0.12`), Fabrik `floatingEdge({ curvature, spread, gap })`, pure Helfer `floatingPath`, `borderPoint`, `parallelInfo`. Gebogen liegt jede Richtung auf ihrer linken Seite, gerade liegen die Spuren symmetrisch um die Mittellinie. Selbstbezug: Schleife oben rechts. Keine Griffe zum Umhängen (die Enden sind Nodes). |
| FL-110 | **Netzwerk-Layout im Plugin `layout`.** `layout({ algorithm: 'layered' \| 'force' \| 'circular' })` (Plugin- und Aufruf-Option, Attribut `layout-algorithm`), Optionen `network: { edgeLength: 80, gap: 40, iterations: 300, seed: 1 }`. Pures Modul `src/layout/network.ts` (`layoutNetwork`), `layoutGraph` leitet bei `force`/`circular` dorthin. `force` ist Stress-Majorisierung (Abstand je Paar = Kanten-Schritte mal `edgeLength` plus mittlere Radien beider Nodes, getrennte Teilgraphen mit größtem Abstand plus einem Schritt), Start auf einem Kreis in Nachbarschaftsreihenfolge plus Rauschen aus `seed` (mulberry32), keine neue Abhängigkeit. `circular`: Kreis, Bogen je Node nach Größe, Radius wächst, bis Nachbarn `gap` halten. Danach ein Überlappungs-Pass (Sweep entlang x). Rahmen wie im Ebenen-Layout als Cluster (erst Inhalt, dann Rahmen als Super-Node mit hochgezogenen Kanten, Mehrfachkanten mit Gewicht `1 + ln(n)`), `fixed` bleibt stehen und zieht mit, `allowReadonly` wie gehabt. Ebenen-Hinweise, `direction` und `frameFlow` gelten dort nicht. |
| FL-111 | **Kleine Rahmen kompakt.** Im Netzwerk-Layout wurden die Mitglieder kleiner Rahmen mit dem Verfahren angeordnet: Zwei Mitglieder (Mensch und Agent) standen 110 bis 150 px auseinander, jeder Rahmen war rund 300 px hoch. Jetzt: `network.frameLayout: 'auto' \| 'grid' \| 'stack' \| 'network'` (Default `'auto'`), `network.compactFrames` (Default 6). `auto` legt Rahmen bis `compactFrames` Mitglieder als Raster (Spaltenzahl mit der kleinsten längeren Seite, bei Gleichstand weniger Spalten; Abstand `gap`; Zellen links in der Spalte, mittig in der Zeile). Reihenfolge: zuerst nach dem Partner draußen (Element der Wurzelebene mit den meisten Kanten zum Mitglied, bei Gleichstand die kleinere ID), darin Nachbarschaftsreihenfolge. Dazu der Typ `FlowWithLayout`. |
| FL-112 | **Eigener Abstand zwischen Rahmen.** `network.frameGap` (Default `gap`) gilt auf der Wurzelebene für Kreis (Bogen je Super-Node) und Überlappungs-Pass, bei `circular` und `force`; `gap` gilt in Rahmen (kompaktes Raster und Netzwerk großer Rahmen). Anlass: Mit einem `gap` waren entweder die Mitglieder zu weit auseinander oder die Rahmen so nah, dass Kantenlabels die Titel verdeckten. `force` hält `frameGap` über den Überlappungs-Pass ein, die Zielabstände bleiben `edgeLength`. Release 0.10.0. |
| FL-113 | **Netzwerk-Layout und Floating Edges als eigene Plugins** (Benutzer: statt der angehobenen Budgets). `network-layout` ist ein Verfahrens-Paket (kein FlowPlugin, wie `engine`): `networkLayout()` liefert `{ force, circular }` für die neue Option `algorithms` des Plugins `layout` (auch je Aufruf und an `layoutGraph`); `layered.ts` kennt nur noch `layered` und schlägt Namen dort nach, unbekannt = Warnung `unknown-algorithm`. Kein Register im Kern oder am Flow: Plugin-Dateien bündeln Nicht-Kern-Module je für sich, ein Modul-Register in `layout` sähe `network-layout` nicht. `floating-edges` registriert `floating`/`floating-curved` per `flow.registerEdgeType` (wie `routing` `orthogonal`) und exportiert `floatingEdge`, `floatingPath`, `borderPoint`; im Kern bleiben `EdgeType.floating`, der Store-Zweig und `parallelInfo` (`geometry/parallel.ts`). Web Component: Tokens `network-layout` (gibt `layout` die Verfahren) und `floating-edges`. Release 0.11.0 (bricht: siehe CHANGELOG). |


---

## 2. PR-Schnitt

| PR | Inhalt | Dateien (Schwerpunkt) | Tests |
|---|---|---|---|
| P75 | Floating Edges (FL-109) und Netzwerk-Layout (FL-110) | `types.ts`, `store/store.ts`, `geometry/floating.ts`, `registry.ts`, `index.ts`, `interaction/reconnect.ts`, `layout/network.ts`, `layout/layered.ts`, `plugins/layout`, `plugins/format`, `iife.ts`, `wc/flowit-editor.ts`, Schema, Demo `examples/network` | Unit Geometrie, Store (ohne Handles, Ziehen, Geschwister, verborgene), Layout (deterministisch, ohne Überlappung, Rahmen, `fixed`, 300 Nodes), Plugin; E2E Demo Light/Dark, Rand, Gegenrichtung, Ziehen, Algorithmen, Nur-Lese, Export, Rezept (r) |
| P77 | Kleine Rahmen kompakt (FL-111), `FlowWithLayout`, Release 0.9.0 | `layout/network.ts`, `plugins/layout`, Doku | Unit Raster, Stapel, Partner-Reihenfolge, beide Verfahren; E2E Demo |
| P78 | `network.frameGap` (FL-112), Release 0.10.0 | `layout/network.ts`, Doku | Unit beide Abstände bei `circular` und `force`, Default unverändert |
| P79 | Netzwerk-Layout und Floating Edges als Plugins (FL-113), Budgets zurück, Release 0.11.0 | `plugins/network-layout/`, `plugins/floating-edges/`, `geometry/parallel.ts`, `layout/layered.ts`, `plugins/layout`, `plugins/format`, `registry.ts`, `index.ts`, `iife.ts`, `wc/flowit-editor.ts`, Demo, Doku, `scripts/size.mjs` | Unit Plugin-Typen, `unknown-algorithm`, Verfahren über `algorithms`; E2E Demo, Rezept |
| P76 | Release 0.8.0 (Etappe 8 und 9) | `package.json`, Lockfiles, `llms-full.txt`, `CHANGELOG.md`, `README.md`, `docs/plan.md` | `npm run check`, `npm run e2e` |

Beide Themen gehen in einen PR, weil sie nur zusammen den Anlass lösen (eine Netzwerk-Ansicht) und sich eine Demo teilen.

---

## 3. Größenbudget

Gemessen in P75 (gzip, vorher → nachher): Core-ESM 32,05 → 33,22 kB, Core-IIFE 33,21 → 34,38 kB, IIFE gesamt 90,28 →
94,26 kB, Plugin `layout` 6,75 → 9,49 kB, Plugin `format` 9,58 → 12,31 kB (beide bündeln `network.ts`). Budgets angehoben
auf Core-ESM 34 kB, Core-IIFE 35 kB, IIFE gesamt 95 kB, `layout` 10 kB, `format` 13 kB. Rückfrage an den Benutzer offen:
Wer die alten Budgets halten will, müsste `network.ts` als eigenes Plugin laden (nur bei `algorithm: 'force' | 'circular'`)
und die Rahmen-Logik mit `layered.ts` teilen.

P77: Plugin `layout` 9,49 → 10,07 kB (kompakte Rahmen), Budget 11 kB; `format` 12,31 → 12,9 kB bleibt unter 13 kB.

---

## 4. Abweichungen in P75

- **Layout-Verfahren `force` ist Stress-Majorisierung, nicht Fruchterman-Reingold:** Ein erster Versuch mit FR (Abstoßung
  plus lineare Schwerkraft) zog Mitglieder ohne Kanten im Rahmen weit auseinander (riesige Rahmen). Stress hält
  Abstände nach Graph-Distanz und braucht keine Schwerkraft. Kosten n² Speicher (bei 1.000 Nodes etwa 16 MB) und Zeit je
  Schritt; ab etwa 450 Nodes sinkt die Zahl der Schritte.
- **Größe im Kräftemodell:** mittlerer Radius `(w + h) / 4` statt halber Diagonale (kompakter); den Rest erledigt der
  Überlappungs-Pass.
- **Culling:** Edge-Rechtecke im Index bleiben die Vereinigung der Node-Rechtecke plus 40 px; sehr weite Bögen können bei
  aktivem Culling am Rand früher verschwinden (in `api.md` notiert).
- **Kanten zu eingeklappten Rahmen:** Der Floating-Pfad endet am Rahmen; die Spuren zählen weiter nach den ursprünglichen
  Endpunkten, mehrere Kanten verschiedener Mitglieder zum selben Rahmen können sich überlagern.

## 5. Abweichungen in P77

- **Release 0.9.0 statt 0.8.1:** neue Optionen (`frameLayout`, `compactFrames`) und ein neuer Typ; wie bisher erhöhen
  Funktionen die zweite Stelle.
- **Abstand im Raster = `gap`** (kein eigener Wert); wer enger will, setzt `network: { gap: 20 }` (gilt dann auch
  zwischen den Rahmen).

## 6. Abweichungen in P79

- **IIFE gesamt sinkt nicht** (94,88 → 95,57 kB, Budget 96): Sie bündelt alle Plugins; dazu kommen zwei Plugin-Hüllen und
  das Verfahrens-Register. Gespart wird bei Core (−0,65 kB), `layout` (−3,2 kB) und `format` (−3,2 kB).
- **Core bleibt etwa 0,5 kB über 0.7.0:** Store-Zweig für `floating`-Typen, `parallelInfo`, Reconnect-Sperre und der
  Vertrag gehören in den Kern (sonst bräuchte das Plugin einen neuen Erweiterungspunkt im Store).
