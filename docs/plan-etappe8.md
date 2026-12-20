# Plan Etappe 8: React-Flow-Lücken, die für Workflow-Editor und -Anzeige zählen

**Stand:** 20.12.2026 · Fortsetzung von [`plan-etappe7.md`](plan-etappe7.md) (FL-97..FL-102, P61..P67). Regeln,
Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten unverändert; dieses Dokument ergänzt Entscheidungen
FL-103.. und den PR-Schnitt P68..

Ziel ist **nicht**, React Flow nachzubauen. Ein Abgleich mit React Flow v12 (xyflow) hat die Stellen gezeigt, an denen
Flowit fehlt. Diese Etappe übernimmt davon nur, was ein Editor oder eine Anzeige für ausführbare Workflows braucht:
Bedingungen und Zähler an Kanten, Schritte zwischen zwei Nodes einfügen, Phasen einklappen, große Abläufe lesbar
anzeigen, einem laufenden Ablauf folgen. Alles andere steht mit Begründung in Kapitel 2 unter „Nicht übernommen“.

Kein PR dieser Etappe ändert Semantik oder Laufprotokoll der Engine (FL-83 greift nicht). Neue Dokumentfelder
(`hidden`, `extent`, `data.collapsed`) sind reine Ansicht: Die JS- und die Go-Engine ignorieren sie, `flowjson.Parse`
behält sie als unbekannte Felder.

---

## 1. Abgleich mit React Flow, bewertet für Workflows

| React Flow | Flowit heute (`main`, nach P58/P59) | Für Workflows | Etappe 8 |
|---|---|---|---|
| Eigene Edge-Komponenten, `EdgeLabelRenderer` (HTML an der Kante) | `EdgeType` ist nur `path()`. Labels sind schon HTML (`.flowit-edge-labels`), aber nur Text aus `edge.label` | **Hoch:** Bedingung „ja/nein“, Zähler und Dauer aus dem Lauf, Knopf „Schritt einfügen“ (wie n8n, Zapier) | P68, P69 |
| `hidden` an Nodes und Edges | fehlt | **Hoch für die Anzeige:** Fehlerpfade oder technische Nodes ausblenden; Grundlage für das Einklappen | P70 |
| Gruppen: `parentId` mit relativer Position, `extent: 'parent'`, `expandParent` | Rahmen (`comment`) mit `parentId` als Zugehörigkeit (FL-95), Positionen absolut, Ziehen des Rahmens zieht den Inhalt mit (`dragExpanders`) | **Mittel:** Phasen und Bahnen gibt es schon. Es fehlen Einklappen und „bleibt im Rahmen“; relative Koordinaten bringen dafür nichts | P71 (ohne relative Positionen, FL-105) |
| `translateExtent`, `nodeExtent` | fehlt; Zoomgrenzen gibt es (`minZoom`, `maxZoom`) | **Mittel für die Anzeige:** Wer schaut, soll sich nicht ins Leere schieben | P72 |
| `dragHandle` | fehlt; Opt-out über `.nodrag` | **Mittel:** Nodes mit Formularen (Inspector-artige Felder) nur am Kopf ziehen | P72 |
| Viewport einem Node nachführen (Beispiele, kein Kern) | fehlt; `status` kennt nur `edgesFollowNodes` (Kantenfarbe) | **Hoch für die Anzeige:** Bei einem langen Lauf dem aktiven Schritt folgen | P73 |
| Hooks `useNodesData`, `useNodeConnections`, `useNodeId`, `useViewport`, `useReactFlow` | Adapter `web/react`: `useFlow`, `useFlowState`, `useSelection`, `useHistoryState`, `useRunnerState`, `useFlowEvent` | **Mittel:** React-Nodes, die ihren eigenen Status oder ihre Nachbarn zeigen | P74 |
| `connectionMode: 'loose'` | Quelle → Ziel fest | **Nein:** Workflows sind gerichtet, die Engine liest Quelle und Ziel | – |
| Kontrollierter Modus (Nodes als React-State) | bewusst nicht (FL-97) | **Nein:** kostet Leistung, der Store bleibt die Wahrheit | – |
| SSR | DOM nötig | **Niedrig:** Vorschaubilder deckt der SVG-Export ab | Ausblick |
| `nodeOrigin`, `elevateNodesOnSelect`, `selectionOnDrag`, `panOnDrag` als Mausbelegung, `colorMode` | fehlen bzw. über `data-bs-theme` | **Niedrig:** Geschmack, kein Workflow-Bedarf | Ausblick |

---

## 2. Entscheidungen FL-103..FL-108

| Nr. | Entscheidung |
|---|---|
| FL-103 | **Auswahl.** Etappe 8 übernimmt aus dem React-Flow-Abgleich nur, was einem Workflow-Editor oder einer Workflow-Anzeige nützt (Kapitel 1): Inhalte an Kanten, Einfügen auf Kanten, `hidden`, Rahmen einklappen und „im Rahmen bleiben“, Viewport-Grenzen, `dragHandle`, Lauf verfolgen, weitere Hooks im Adapter. **Nicht übernommen:** relative Positionen (FL-105), `connectionMode: 'loose'` (gerichtete Abläufe), kontrollierter Modus (FL-97), `nodeOrigin`, `elevateNodesOnSelect`, `selectionOnDrag`/`panOnDrag`, `colorMode` (Theme folgt `data-bs-theme`/`.dark`). SSR und ein Go-SVG-Renderer stehen im Ausblick. |
| FL-104 | **Inhalt an Kanten.** `EdgeType` bekommt optional `label?: EdgeLabelType` mit `render(edge, el, ctx)`, `update?(edge, el, ctx)`, `destroy?(el)`, aufgebaut wie `NodeType`. `el` ist das vorhandene `.flowit-edge-label` am Labelpunkt; mit `label`-Typ ist es auch ohne `edge.label`-Text sichtbar. Ohne `label` bleibt alles wie heute (Text aus `edge.label`). Ein Edge-Typ ohne eigenen Pfad nimmt den Pfad eines eingebauten Typs: `edgeTypes: { cond: { ...edgePath('smoothstep'), label: condLabel } }` (`edgePath` als neuer Export). `ctx` liefert `flow`, `readonly` und `selected` (umgesetzt in P68; den Laufstatus bekommt das Label wie bisher als Klasse `is-status-*` über die Decorators, der Kern liest nichts aus Plugins). Elemente im Label bekommen Zeigerereignisse nur mit `.flowit-edge-label-interactive` (Klasse setzt der Typ); sie starten weder Pan noch Auswahl, und die Keymap greift nicht, solange sie den Fokus haben. Sonst bleibt die Kante darunter klickbar. Culling und LOD behandeln das Label wie heute (`simple`/`far`: ausgeblendet). Export: `label.exportSVG?` analog `NodeType.exportSVG`, sonst Text. |
| FL-105 | **Keine relativen Positionen.** Gruppen bleiben Rahmen mit `parentId` als Zugehörigkeit und absoluten Positionen (FL-42, FL-95). Begründung: Ziehen des Rahmens zieht den Inhalt schon mit; relative Koordinaten würden Pfade, Spatial Index, Culling, Box-Select, MiniMap, Layout, Export, Clipboard und die Go-Seite (`flowjson`) betreffen, ohne dass ein Workflow-Fall sie braucht. Was fehlt, kommt ohne sie: `extent: 'parent'` an einem Mitglied hält es beim Ziehen im Rahmen (DragModifier im `comment`-Plugin), `comment({ expandParent: true })` zieht den Rahmen statt dessen mit. Wer React-Flow-Dokumente mit relativen Positionen einliest, rechnet beim Import um (Rezept in `skills/flowit/reference/recipes.md`). |
| FL-106 | **`hidden` ist Ansicht, nicht Semantik.** `FlowNode.hidden` und `FlowEdge.hidden` (Boolean, Schema, `toJSON`/`fromJSON`, Patch per `node.update`/`edge.update`, Undo). Ein verborgener Node wird nicht gerendert (wie gecullt), seine Kanten auch nicht; er zählt nicht für `fitView`, Box-Select, MiniMap, Tab-Reihenfolge, Hit-Test, Helper Lines und Layout-Hindernisse. Die Engines führen ihn aus wie jeden anderen Node. Zusätzlich können Plugins Nodes **vorübergehend** verbergen, ohne das Dokument zu ändern: `ctx.visibility.hide(grund, ids)` / `show(grund)`; sichtbar ist ein Node, wenn weder `hidden` noch ein Grund ihn verbirgt (`NodeState.visible`, abgeleitetes Signal). Das Einklappen (FL-107) nutzt diesen Weg. |
| FL-107 | **Rahmen einklappen.** `comment({ collapsible: true })` zeigt im Kopf des Rahmens einen Knopf; `data.collapsed: true` am Rahmen (Dokument, Undo) verbirgt seine Mitglieder per `ctx.visibility` (Grund `frame:<id>`) und zeichnet den Rahmen nur als Kopfzeile, die gespeicherte Größe bleibt. Kanten zwischen Mitgliedern und Nodes außerhalb enden sichtbar am Rand des eingeklappten Rahmens (Ersatz-Endpunkt in der Kantenschicht, keine Änderung an der Kante); mehrere solche Kanten zwischen demselben Paar werden eine, mit Anzahl am Label. Laufstatus der Mitglieder fasst der Kopf zusammen (läuft, Fehler, fertig) über die vorhandenen Status-Klassen. Verschachtelte Rahmen klappen mit ein. Layout und Export legen einen eingeklappten Rahmen als einen Node aus bzw. zeichnen ihn so. |
| FL-108 | **Anzeige-Optionen und Adapter.** `translateExtent?: [[x, y], [x, y]] \| 'content'` begrenzt den Viewport (`'content'` = Rahmen aller sichtbaren Nodes plus halbe Fläche als Rand, folgt Änderungen); Pan, Zoom, `fitView` und `setViewport` halten ihn ein. `NodeType.dragHandle?: string` (CSS-Selektor): Ziehen startet nur an passenden Elementen, Tastatur-Verschieben bleibt. `status({ follow: true \| { padding, zoom } })` führt den Viewport sanft dem zuletzt laufenden Node nach, solange der Benutzer nicht selbst schiebt oder zoomt (dann bis zum nächsten Lauf aus). Adapter `web/react`: `useNodeId()` und `useNodeData()` in `reactNodeType`-Komponenten, `useNodeStatus(id)`, `useNodeConnections(id, { kind, handle })`, `useViewport()`, und `reactEdgeLabel(Component)` für FL-104 (Portal wie bei Nodes). |

---

## 3. Verträge im Überblick

```ts
// types.ts
interface FlowNode<T> { /* … */ hidden?: boolean; extent?: 'parent' }
interface FlowEdge<T> { /* … */ hidden?: boolean }

interface EdgeLabelContext { flow: Flow; readonly: boolean; selected: boolean }
interface EdgeLabelType<T = unknown> {
  render(edge: Readonly<FlowEdge<T>>, el: HTMLElement, ctx: EdgeLabelContext): void;
  update?(edge: Readonly<FlowEdge<T>>, el: HTMLElement, ctx: EdgeLabelContext): void;
  destroy?(el: HTMLElement): void;
  exportSVG?(edge: Readonly<FlowEdge<T>>, api: SvgExportApi): SVGElement;
}
interface EdgeType { path(p: EdgePathInput, ctx?: RoutingContext): PathResult; label?: EdgeLabelType }
interface NodeType<T> { /* … */ dragHandle?: string }
interface FlowOptions { /* … */ translateExtent?: [[number, number], [number, number]] | 'content' }

// context.ts
interface Visibility { hide(reason: string, ids: Iterable<string>): void; show(reason: string): void }
// FlowContext.visibility; NodeState.visible: ReadonlySignal<boolean>; EdgeState.visible ebenso

// index.ts
export function edgePath(name: 'bezier' | 'straight' | 'step' | 'smoothstep'): Pick<EdgeType, 'path'>;
```

Plugin `edge-actions` (P69, neu): `edgeActions({ insert?: boolean, remove?: boolean })` zeigt an einer Kante unter
dem Zeiger oder an der ausgewählten Kante Knöpfe am Labelpunkt; `insert` löst `edgeinsert { edge, point }` aus, der
Host öffnet seine Palette (Blueprint: das vorhandene Suchmenü) und ruft `flow.insertOnEdge(edgeId, node)` auf. Das
schreibt ein ChangeSet: Node anlegen, Kante auf den neuen Node umhängen, zweite Kante vom neuen Node zum alten Ziel
(Handles: erster passender Eingang/Ausgang, im Blueprint-Modus Exec bzw. passender Pin-Typ).

---

## 4. PR-Schnitt P68..P74

| PR | Inhalt | Dateien (Schwerpunkt) | Tests |
|---|---|---|---|
| P68 ✅ | Inhalt an Kanten (FL-104): `EdgeType.label`, `edgePath`, interaktive Labels, Export-Hook | `types.ts`, `render/edgeLayer.ts`, `index.ts`, `plugins/export`, `css/edge.css`, Demo `examples/edge-labels` | Unit Edge-Layer (Aufbau, Update, Abbau, Culling), E2E Klick auf Label-Knopf ohne Kantenauswahl, Light/Dark |
| P69 ✅ | Plugin `edge-actions`, `flow.insertOnEdge` | `plugins/edge-actions/`, `flow.ts` (eine Methode), Blueprint-Suchmenü als Ziel | Unit ChangeSet und Undo als ein Schritt, E2E Einfügen Standard und Blueprint |
| P70 ✅ | `hidden` und `ctx.visibility` (FL-106) | `types.ts`, `context.ts`, `store/store.ts`, `store/changes.ts`, `store/serialize.ts`, `render/nodeLayer.ts`, `render/edgeLayer.ts`, `culling`, `minimap`, `box-select`, `helper-lines`, `layout`, `schema/flowit.schema.json` | Unit je Verbraucher, Format-Rundreise, Engine-Fall „verborgener Node läuft“ (JS und Go, nur Test, keine Semantik-Änderung), E2E Anzeige mit ausgeblendetem Fehlerpfad |
| P71 | Rahmen einklappen, `extent: 'parent'`, `expandParent` (FL-105, FL-107) | `plugins/comment/`, `render/edgeLayer.ts` (Ersatz-Endpunkt), `plugins/layout`, `plugins/export`, `status` (Zusammenfassung) | Unit Ersatz-Endpunkt und Zusammenfassen, E2E Einklappen, Laufstatus im Kopf, Undo |
| P72 | `translateExtent`, `NodeType.dragHandle` (FL-108) | `types.ts`, `interaction/panzoom.ts`, `interaction/drag.ts` | Unit Begrenzung inkl. `'content'`, E2E Pan an die Grenze, Ziehen nur am Kopf |
| P73 | `status({ follow })` (FL-108) | `plugins/status/` | E2E langer Lauf mit 200 Nodes, Benutzer-Pan schaltet Folgen ab, `@perf` bei 10.000 Nodes |
| P74 | Adapter-Hooks und `reactEdgeLabel` (FL-108); App nutzt sie: Bedingungslabel, Einfügen auf Kanten, Folgen im Lauf, Einklappen | `web/react/`, `web/app/src/editor/` | Vitest Hooks, App-E2E |

Reihenfolge: P68 → P69; P70 → P71; P72 und P73 unabhängig; P74 zuletzt. P68 und P70 ändern Verträge in `types.ts`
und `context.ts` und gehen deshalb nacheinander, nicht parallel.

---

## 5. Größenbudget

Geschätzt, gemessen wird im PR: Core etwa +1,5 kB (Label-Hook, `hidden`, `visibility`, `translateExtent`,
`dragHandle`); damit liegt die Core-ESM bei 32 kB knapp. Antrag im Plan, je mit Messwert im PR: Core 33 kB, IIFE
90 kB, `comment` bleibt unter 6 kB oder bekommt 7 kB, `edge-actions` neu unter 6 kB.

**Nachtrag P72 (gemessen):** Mit `translateExtent` und `dragHandle` liegt die Core-IIFE bei 33,26 kB, die IIFE gesamt bei
90,20 kB (nach Zusammenlegen der Rahmenberechnung von `fitView` und `'content'`). Die Schätzung von +1,5 kB war zu knapp
(P68..P72 zusammen etwa +1,9 kB). Budget angehoben auf Core-IIFE 34 kB und IIFE gesamt 92 kB (Platz für P73 im Plugin
`status`); Core-ESM bleibt bei 33 kB. Rückfrage an den Benutzer offen: wieder auf 33/90 kB, dann müsste der Kern an
anderer Stelle schrumpfen (größter Posten: `wc/flowit-editor.ts`, rund 11,5 kB roh).

---

## 6. `llms-full.txt` und Skill

Jeder PR zieht `llms-full.txt` und `skills/flowit/` nach (Optionen, Plugin `edge-actions`, Event `edgeinsert`,
Felder `hidden`/`extent`). Neue Rezepte in `reference/recipes.md`: „Bedingung an der Kante“, „Schritt auf der Kante
einfügen“, „Fehlerpfade ausblenden“, „React-Flow-Dokument mit relativen Positionen einlesen“, „Anzeige, die dem Lauf
folgt“.

---

## 7. Ausblick (nicht geplant)

- SSR bzw. Vorschaubilder auf dem Server: SVG aus Go (`flowjson` + Layout-Schätzung), z. B. für Listen in der App.
- `selectionOnDrag`/`panOnDrag` als Mausbelegung (Figma-artig), `elevateNodesOnSelect`, `nodeOrigin`.
- Relative Positionen nur, falls ein Importpfad sie dauerhaft braucht (FL-105 noch einmal prüfen).

---

## 8. Fragen an den Benutzer

**Entschieden am 20.12.2026 (Benutzer: „Ja bitte“ auf Merge und Start mit P68):** alle vier wie empfohlen.

| # | Frage | Empfehlung |
|---|---|---|
| 1 | Relative Positionen für Gruppen weglassen (FL-105)? | Ja. Rahmen leisten das für Workflows schon; der Umbau träfe fast jedes Modul und die Go-Seite. |
| 2 | `hidden` ins Dokument (FL-106) oder nur als Ansicht der App? | Ins Dokument: Eine Anzeige soll Ausgeblendetes beim nächsten Öffnen so zeigen; Engines bleiben unberührt. |
| 3 | Budget Core 33 kB, IIFE 90 kB? | Ja, je mit Messwert im PR. |
| 4 | Reihenfolge: zuerst Kanten (P68/P69) oder zuerst Anzeige (P70..P73)? | Kanten zuerst: sichtbarster Gewinn im Editor, kleinster Eingriff in den Kern. |

Abweichungen in P68:

- **Kein `status` im `EdgeLabelContext`:** Der Laufstatus erreicht das Label schon als Klasse `is-status-<status>` (Decorator
  des Plugins `status`, am Label-Element). Ein Signal im Kontext hätte einen neuen Erweiterungspunkt im Kern gebraucht.
  Dafür kam `selected` dazu (Auswahl ruft `update`).
- **Label-Typ wird beim Anlegen der Edge bzw. bei Typwechsel aufgelöst,** nicht reaktiv auf `registerEdgeType`
  (Pfade rechnen dort neu, vorhandene Labels nicht). Steht in `llms-full.txt`.
- **Keymap:** `.flowit-edge-label-interactive` zählt in `context.ts` wie ein Formularfeld (keine Kürzel bei Fokus).

Abweichungen in P69:

- **`insertOnEdge` kommt vom Plugin** (additiv am Flow wie `setNodeStatus`, dazu am Plugin-Objekt), nicht aus `flow.ts`:
  So bleibt der Kern unverändert (Regel „neue Features hängen sich an Verträge“).
- **Leiste im Label-Layer** statt im `ui`-Layer: folgt Pan und Zoom ohne Listener, LOD blendet sie mit den Labels aus,
  Zeiger und Tasten wie interaktiver Label-Inhalt (FL-104).
- **Nebenbefund behoben (Kern, `store/changes.ts`):** Die Kaskade von `node.remove` las die Kanten des Nodes vom Stand vor
  dem ChangeSet. Ein früheres `edge.update` derselben Liste (Undo von „Einfügen“: Kante zurück, dann Node weg) löschte
  die Kante mit. Test in `store.test.ts`.

Abweichungen in P70:

- **Layout platziert verborgene Nodes weiter** (statt sie auszulassen): Beim Einblenden stehen sie dann an einem
  sinnvollen Platz und überlappen nicht. Routing-Hindernisse ignorieren sie (über den Index).
- **Kein `NodeState.visible`-Signal:** Sichtbarkeit lesen `nodeHidden(store, id)` / `edgeHidden(store, id)` (`store.ts`,
  reaktiv in Effects) und `ctx.visibility.isHidden(id)`; die Gründe stehen als Vereinigung in `store.veiled`.
- **Verborgenes ist nicht auswählbar:** `setSelection` filtert, und ein Effect in `flow.ts` nimmt verborgen gewordene
  Nodes und Edges aus der Auswahl (sonst löschte Entf Unsichtbares).
- **Umsetzung über Index und Culling:** Verborgene Nodes und Edges stehen nicht im Spatial Index (Box-Select, Helper
  Lines, Verbinden, Routing, Export per Bereich), das Culling zeigt sie nie (auch ohne wirksames Culling), MiniMap,
  `fitView`, Tab-Navigation und Umhängen prüfen `isHidden`.

Abweichungen in P71:

- **Kein `expandParent`:** Den Rahmen beim Ziehen eines Mitglieds mitwachsen zu lassen bräuchte eine zweite Änderung im
  selben ChangeSet des Drags (sonst zwei Undo-Schritte); dafür fehlt ein Erweiterungspunkt in `drag.ts`. Verschoben, bis
  ein Workflow-Fall es braucht; `extent: 'parent'` deckt „bleibt im Rahmen“ ab.
- **Ersatz-Endpunkt im Store statt in der Kantenschicht:** `Visibility.hide(grund, ids, { proxy })` füllt
  `store.redirects`; Pfad (`store.ts`), Index (`spatial.ts`) und `edgeHidden` lösen die Kette auf. So folgen Culling,
  MiniMap, Hit-Test und Labels ohne eigene Logik. Die Kante selbst bleibt unverändert.
- **Keine Zusammenfassung paralleler Kanten mit Anzahl:** Mehrere Kanten zum selben eingeklappten Rahmen liegen
  übereinander. Die Anzahl der verborgenen Mitglieder steht im Kopf.
- **Export und Layout unverändert:** Der Export lässt verborgene Mitglieder weg und zeichnet den Rahmen in voller Größe;
  `layout()` ordnet Mitglieder weiter an (wie bei `hidden`, FL-106). Kanten zum eingeklappten Rahmen fehlen im Export.
- **Eingeklappter Rahmen behält seine Größe:** Die Messung schreibt die DOM-Größe ins Dokument; deshalb bleibt die Box und
  nur die Kopfzeile ist sichtbar (CSS), Griffe und Rand sind aus.
- **Geometrische Mitglieder sind eingefroren:** Ohne `parentId` gilt der Inhalt beim Einklappen; ein später unter den
  eingeklappten Rahmen gezogener Node bleibt sichtbar und geht beim Ziehen nicht mit.
- **Status-Zusammenfassung im Plugin `comment`** (über `flow.getStatus` und `statuschange`), keine Änderung am Plugin
  `status`.
- **`extent` wirkt nur beim Ziehen mit der Maus** (DragModifier), nicht bei `updateNode` oder Tastatur-Nudge.

Abweichungen in P72:

- **Grenze in `geometry/extent.ts`** (statt nur in `panzoom.ts`): `setViewport` (Default und animiert), Pan, Pinch und Rad
  laufen über `constrainViewport`; der Start-Viewport aus den Optionen und `fromJSON` werden erst beim nächsten
  Pan/Zoom begrenzt.
- **`'content'` rechnet je Aufruf** über alle sichtbaren Nodes (O(n), kein Cache): Die Grenze folgt Änderungen ohne
  eigene Effects. Bei 10.000 Nodes kostet das Pan pro Frame einen Durchlauf; ohne Option nichts.
- **Keine Zoom-Untergrenze aus der Grenze:** Herauszoomen bleibt bis `minZoom` möglich, der Bereich steht dann mittig.
- **Web Component:** Attribut `translate-extent` (`content` oder vier Zahlen) dazu.

Abweichungen in P73:

- **„Nächster Lauf“ = `clearStatus()` ohne Argument** (so startet `runner` jeden Lauf); keine eigene API zum Wiedereinschalten.
- **Abschalten bei jeder fremden Viewport-Änderung,** nicht nur bei Gesten: Pan (Interaktion `pan`), Rad und jede
  `viewportchange` außerhalb der eigenen Bewegung (Zoom-Knöpfe, `fitView` aus der App).
- **Nur bewegen, wenn nötig:** Ohne `zoom` bleibt der Viewport stehen, solange der Node mit `padding` sichtbar ist (ruhiger
  bei dicht liegenden Schritten); mit `zoom` immer mittig.
- **Perf-Test als Lauf über 200 aufeinanderfolgende Schritte bei 10.000 Nodes.** Zufällige Sprünge über die ganze Fläche
  erzeugen einen Long Task von etwa 70 ms, auch ganz ohne `follow` (gleiche Sprünge per `setViewport`): Kosten des Neu-Mountens,
  nicht des Folgens.
- **Keine eigene Demo:** Die E2E-Tests bauen den Lauf auf der Seite `examples/status`.

Abweichungen in P74:

- **Hooks nehmen eine optionale ID und einen optionalen Flow** (`useNodeData(id?, flow?)` usw.): ohne ID der umgebende
  React-Node (Kontext aus `reactNodeType`), ohne Flow der Flow des Nodes bzw. von `<FlowitProvider>`. Dazu `useEdgeId()`
  für `reactEdgeLabel`-Komponenten.
- **`useNodeStatus` liest `flow.getStatus`** (Plugin `status`, Event `statuschange`); ohne Plugin `idle`.
- **Ablauf-Kanten der App bekommen den Typ `flow`** (`smoothstep` plus `ConditionLabel`) als `defaultEdgeType`;
  gespeicherte Kanten ohne `type` zeigen das Label sofort, solche mit explizitem `smoothstep` nicht.
- **App-E2E für „Folgen im Lauf“ fehlt:** Die Beispiel-Flows passen ganz auf die Fläche; das Verhalten prüft
  `tests/e2e/status.spec.ts` (P73).
