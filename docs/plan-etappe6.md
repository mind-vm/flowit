# Plan Etappe 6: Felder mit Ausgangswert, Nur-Lese-Semantik, Rahmen per `parentId`, kompakte Nodes

**Stand:** 15.12.2026 · Fortsetzung von [`plan-etappe5.md`](plan-etappe5.md) (FL-87..FL-91, P50..P54, Release 0.6.x,
`go/engine` v0.3.0). Regeln, Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten unverändert; dieses Dokument
ergänzt Entscheidungen FL-92.. und den PR-Schnitt P55..

Anlass ist die Blueprint-Sicht der Workflow-Engine in thinking-core (Phase 3, `workflow serve --ui`): Die Oberfläche
lädt einen Ablauf als Blueprint-Dokument, zeigt ihn schreibgeschützt an, lässt nur ausgewählte Werte (Schwellen,
Fristen) ändern und zeigt, was vom veröffentlichten Stand abweicht. Flowit liefert dafür nur Darstellung und Bedienung;
was eine Änderung bedeutet, übersetzt der Host. Die Engine (`src/engine/`, `go/engine/`) ist nicht betroffen: Kein PR
dieser Etappe ändert Semantik oder Laufprotokoll, FL-83 greift nicht, die Go-Module bleiben auf v0.3.0.

---

## 1. Ausgangslage (Stand `main`, 0.6.2), gemessen

Gemessen am 15.12.2026 gegen das gebaute `dist/flowit.iife.js` 0.6.2 in Chromium (Playwright aus `node_modules`),
mit Probe-Seiten außerhalb des Repositorys. Jede Zeile unten ist ein ausgeführter Versuch, kein Lesen des Codes.

| # | Versuch | Ergebnis | Folge |
|---|---|---|---|
| M1 | Fork: ein Exec-Ausgang `out` (Default `maxConnections` 1) mit drei Kanten zu `a`, `b`, `c`; dazu zwei Daten-Kanten auf einen Daten-Eingang (Default 1). Geladen per `createFlow({ nodes, edges })` und per `flow.fromJSON` | Alle fünf Kanten bleiben, keine Warnung in der Konsole; drei Exec-Kanten im DOM. Gleiches mit `maxConnections: 3` | `fromJSON` prüft Kardinalität nicht (nur Struktur, Dubletten, Node und Handle, `store/serialize.ts`). Das Laden einer Fork ist sicher. |
| M2 | Dieselbe Fork editierbar, neue Exec-Kante von `fork.out` zu einem vierten Node ziehen; Default `maxConnections` 1, `replaceOnMax` (Blueprint setzt es auf `true`) | **Alle drei** bestehenden Kanten werden entfernt, nur die neue bleibt (ein ChangeSet) | `checkConnection` ersetzt bei `m === 1` alle Kanten des Pins (`interaction/connect.ts`). Eine Fork **muss** `maxConnections` = Zahl der Zweige tragen, sonst löscht ein Zug alle Zweige. |
| M3 | Wie M2 mit `maxConnections: 3` | Vierte Kante abgelehnt (`max`), die drei bleiben | Die Engine-Seite (thinking-core PR2) setzt `maxConnections` an der Fork; Flowit braucht dafür nichts Neues. |
| M4 | `readonly: true`, Blueprint-Node mit Feldern `number`, `text`, `select`; Eingabe per `fill`, Tastatur und `selectOption` | Felder nicht `disabled`, bedienbar; `data.values` wird geschrieben (`{a:n: 15000, a:t: "3d", a:s: "y"}`), je Tastendruck ein nicht-transientes `node.update` (8 `changes`-Events für 1 Leeren + 5 Ziffern + 2 Felder) | Felder ignorieren `readonly` (FL-94). Drag und Connect sind im selben Lauf gesperrt (Node bleibt bei 300/20). |
| M5 | `readonly: true`, `flow.layout()` aus Code | `{ changed: 0, warnings: [] }`, nichts bewegt, kein Hinweis | Still verweigert (`plugins/layout/index.ts`); der Host erfährt nicht, warum (FL-94: Option und Warnung). |
| M6 | `readonly: true`, Doppelklick auf eine Blueprint-Exec-Kante | Ein `bp-reroute`-Node wird eingefügt (3 Nodes, 2 Edges) | `blueprint/reroute.ts` prüft `readonly` nicht: eine Strukturänderung im Nur-Lese-Modus (FL-94, Fehler). Palette, Kommentar-Rahmen (Titel, Farbe, Drag, `c`), Clipboard und Resizer prüfen `readonly` bereits. |
| M7 | Drei `comment`-Rahmen (400×300) und fünf Blueprint-Nodes, **alle an `{0,0}`** wie die Engine sie liefert, Nodes mit `parentId` auf ihren Rahmen; `flow.getNode`, `toJSON`, dann `flow.layout()` | `parentId` ist nach dem Laden weg (`getNode(...).parentId` und `toJSON()` ohne Feld). Nach dem Layout liegen alle fünf Nodes in Rahmen A (1318×167), B und C sind leer (48×84) | Der Store verwirft `parentId` (`store/store.ts`, `store/serialize.ts` kennen es nicht). Zugehörigkeit nur aus der Geometrie ist bei Startpositionen `{0,0}` beliebig: gleich große, deckungsgleiche Rahmen, der erste gewinnt. FL-95 muss also den Store anfassen, nicht nur das Layout. |

Weitere Stellen aus dem Code (gelesen, durch die Versuche bestätigt):

| Stelle | Heute | Folge |
|---|---|---|
| `render/handles.ts` `setAttrs` | `label` wird `title` des Handles; kein zweiter Text | Pin-Beschreibung getrennt vom Label (FL-93) |
| `blueprint/node.ts` | Feld hat nur `pin`, `kind`, `options`; `values` werden ohne Prüfung geschrieben; `signature` umfasst `fields` (Änderung an einem Feld baut den Node neu) | `readonly`, `hint`, `initial` am Feld (FL-92); Sperre per `readonly`-Signal (FL-94) |
| `layout/document.ts` | Rahmen-Zugehörigkeit nur geometrisch (`group` = kleinster umschließender Rahmen), mit `positions: false` (Builder) gar keine | `parentId` hat Vorrang (FL-95) |
| `layout/layered.ts` `layoutGraph` | eine `Cfg` (Richtung, Abstände) für Wurzel und Rahmen-Inhalt; Rahmen sind auf der Wurzelebene ein großer Node | `frameFlow`: eigene Richtung nur für die Wurzelebene (FL-95), ohne neues Verfahren |
| `plugins/format/validate.ts` | kein Code für `parentId`, keine Kardinalität | `parent-ref` (FL-95) |
| `schema/flowit.schema.json` | `parentId`: „Reserved for groups; currently ignored.“ | Text anpassen (FL-95); thinking-core hält eine Kopie des Schemas |
| `plugins/export/svg.ts` | Blueprint-Node immer mit Kopfzeile (`bpHeader`) | kompakte Nodes auch im Export (FL-96) |
| `plugins/controls` | Lock-Button schaltet `readonly` um (Default an) | Die Demo und der Host einer Nur-Lese-Ansicht setzen `showLock: false` (keine neue Option) |
| Größen (`npm run size`, 0.6.2) | Core 30,18/32 kB, IIFE 83,71/85 kB, CSS 6,85/7 kB, `blueprint` 7,84/9 kB, `layout` 6,45/7 kB, `export` 5,82/6 kB, `format` 9,16/10 kB | CSS und `export` haben fast keinen Spielraum (Kap. 5) |

---

## 2. Entscheidungen FL-92..FL-96

| Nr. | Entscheidung |
|---|---|
| FL-92 | **Inline-Felder bekommen `readonly`, `hint`, `initial`.** `readonly: true`: das Steuerelement ist `disabled` (nicht fokussierbar, Screenreader melden es als nicht verfügbar), unabhängig vom Nur-Lese-Modus des Editors. `hint`: Text als `title` am Feld-Wrapper `.flowit-bp-field` (am Wrapper, weil Browser Zeigerereignisse an `disabled`-Elementen nicht einheitlich liefern) und als `aria-description` am Steuerelement; ohne `readonly` ebenso, als Erklärung. `initial`: der Ausgangswert. Weicht `values[pin]` davon ab (strikt gleich nach dem Typ des Feldes: `number` als Zahl, `checkbox` als Boolean, sonst Text), bekommt der Wrapper `is-changed` und der Node-Element `data-flowit-changed="<Anzahl>"`; bei 0 fehlt das Attribut. Fehlt `values[pin]`, zeigt das Feld `initial` und gilt als unverändert. Neuberechnung in `syncValues`, also auch während des Tippens im fokussierten Feld (heute überspringt `syncValues` das fokussierte Feld nur beim Setzen des Werts). Gezählt werden alle Felder des Nodes, auch die eines verbundenen Eingangs (Sichtbarkeit entscheidet weiter CSS). Rein darstellend: kein neues Event, die Änderung kommt wie heute als `node.update` über `changes`. Unbekannte Schlüssel am Feld (thinking-core setzt `bind`) bleiben unangetastet in `data.fields`. Token `--flowit-bp-changed` (Default `var(--tblr-yellow, #f59f00)`) für Rand des Felds und eine Marke am Node. |
| FL-93 | **Pins und Handles bekommen `description`**, getrennt von `label`. `HandleDef.description?: string` (Core-Vertrag, `types.ts`), `BlueprintPin` erbt es. `render/handles.ts`: `title = description ?? label`, dazu `aria-description = description` (nur wenn gesetzt). Der Blueprint-Node setzt denselben `title` an die Pin-Zeile `.flowit-bp-pin`, damit der Tooltip auch über der Beschriftung erscheint. `blueprintHandles` reicht `description` durch. Ohne `description` bleibt alles wie heute. |
| FL-94 | **`readonly` sperrt die Struktur; Inline-Felder nur auf Wunsch.** Ein Feld ist gesperrt, wenn `field.readonly` gesetzt ist **oder** der Editor `readonly` ist und das Plugin nicht `blueprint({ valuesInReadonly: true })` hat. Mit `valuesInReadonly` bleiben im Nur-Lese-Modus genau die Felder ohne `readonly` bedienbar; Drag, Connect, Löschen, Palette, Reroute bleiben gesperrt. Umsetzung im Plugin, ohne Core-Vertrag: `blueprint()` registriert den Node-Typ als Fabrik über `ctx.store.readonly` (statt des Moduls `blueprintNodeType`), ein `effect` auf `store.readonly` setzt `disabled` an allen gemounteten Blueprint-Nodes nach, frisch gemountete (Culling) lesen den Zustand beim `render`. `commit` prüft die Sperre ein zweites Mal (ein programmatisch ausgelöstes `input` schreibt nicht). **Fehler aus M6:** `reroute.ts` fügt im Nur-Lese-Modus nichts ein. **Layout:** `layout({ allowReadonly: true })` erlaubt `flow.layout()` aus Code im Nur-Lese-Modus (ein ChangeSet wie sonst); Tastenkürzel, Controls-Button und Kontextmenü bleiben gesperrt. Ohne die Option liefert `flow.layout()` im Nur-Lese-Modus weiter `changed: 0`, aber mit Warnung `{ code: 'readonly', id: '', message: 'flow is readonly; use layout({ allowReadonly: true })' }` statt stiller leerer Liste (M5). Web Component: `valuesInReadonly` und `allowReadonly` über `data-plugin-options`, kein neues Attribut. |
| FL-95 | **`parentId` an einem Node, der auf einen `comment`-Rahmen zeigt, ist ausdrückliche Zugehörigkeit; Positionen bleiben absolut.** Anders als die in FL-42 verworfenen Gruppen macht `parentId` hier keine Position relativ und betrifft weder Pfade noch Index, Culling oder Hit-Test. Der Store behält `parentId` (M7: heute verworfen): `NodeState.parentId` als einfaches Feld wie `layout`, durch `fromJSON`/`toJSON`, `node.add` und `node.update`-Patch (`changes.ts`, Schlüssel löscht mit `undefined`). **Layout** (`layout/document.ts`, umgesetzte Fassung nach dem Review von P58, siehe „Abweichungen in P58“): **Rahmen-Modus** – trägt irgendein Node ein `parentId` auf einen vorhandenen Rahmen der Eingabe, gilt nur noch `parentId`: ein Node gehört zu dem Rahmen, auf den sein `parentId` zeigt, alle anderen Nodes (auch die in leeren Rahmen liegenden) gehören zu keinem Rahmen, Geometrie zählt nicht. Ohne ein solches `parentId` im Dokument werden alle Nodes wie heute geometrisch zugeordnet. Ein `parentId` auf etwas anderes als einen Rahmen zählt nicht. Das gilt auch mit `positions: false` (Builder). Das Layout ordnet zuerst den Inhalt jedes Rahmens und zieht den Rahmen danach um den Inhalt (wie heute). **`frameFlow`**: neue Option von Layout-Plugin, `layoutGraph` und Aufruf, Typ `LayoutDirection`, Default = `direction` (heutiges Verhalten). Gesetzt gilt sie nur für die Wurzelebene (Rahmen und lose Nodes), der Inhalt jedes Rahmens läuft in `direction`; innere Rahmen (Rahmen im Rahmen) in `direction`. Auf der Wurzelebene zählen mit `frameFlow` nur Exec-Kanten für die Ebenen (sonst alle; bleibt dort keine Exec-Kante, zählen auch mit `frameFlow` alle), damit ein Datendraht, der Abschnitte überquert, die Reihenfolge der Abschnitte nicht verschiebt; Nodes ohne Exec-Kante auf der Wurzelebene (thinking-core `#input`) stehen in der ersten Ebene. **`validate`** (`plugins/format/validate.ts`): Code `parent-ref` für `parentId` auf einen unbekannten Node, auf sich selbst oder in einem Kreis; ein `parentId` auf einen Node, der kein Rahmen ist, ist erlaubt (bleibt für Gruppen reserviert) und wird vom Layout ignoriert; ein `parentId`, das kein String ist, meldet `bad-field`. **Plugin `comment`:** Der Drag-Expander folgt derselben Regel wie das Layout: im Rahmen-Modus nimmt er genau die Nodes mit `parentId` auf den Rahmen mit, sonst wie heute die geometrisch enthaltenen; `createAround` und `c` setzen kein `parentId` (Rahmen von Hand bleiben geometrisch). **Löschen:** Das Entfernen eines Nodes löscht `parentId` der bleibenden Kinder im selben ChangeSet (`expandCascade` in `store/changes.ts`: `node.update` mit `parentId: undefined` vor dem `node.remove`, Undo stellt beides her); das gilt für jeden Eltern-Node, nicht nur für Rahmen. Schema-Text: „Membership in a comment frame (node of type 'comment'): auto-layout arranges the node inside that frame. Positions stay absolute. Other parents are reserved for groups.“ |
| FL-96 | **Kompakte reine Nodes:** `data.compact: true` zeichnet einen Blueprint-Node ohne Kopfzeile: Klasse `is-compact` am Node-Element, Titel groß und mittig zwischen der Eingangs- und der Ausgangsspalte (UE-„pure“: `>`, `??`, `NICHT`), `subtitle` und `icon` entfallen, `color` färbt den Rand. Pins, Felder, Regeln, Kardinalität bleiben gleich. Die Schätzungen ohne Messung ziehen nach: Anker des Exec-Pins (`document.ts`, heute `44 + subtitle + row·30 + 15`) ohne Kopf und `estimateSize` (`layered.ts`) mit kleinerer Höhe. Export (`plugins/export/svg.ts`): ohne Kopf, Titel mittig. `compact` ist Teil der `signature` (Umschalten baut neu auf). |

---

## 3. Verträge im Überblick

```ts
// src/types.ts
interface HandleDef {
  /* … */
  /** Längerer Text für Tooltip und Screenreader (FL-93); `label` bleibt die Beschriftung. */
  description?: string;
}
interface FlowNode<T> {
  /* … */
  /** Zugehörigkeit zu einem Kommentar-Rahmen (FL-95); Positionen bleiben absolut. Andere Eltern: reserviert (Gruppen). */
  parentId?: string;
}
interface BlueprintField {
  pin: string;
  kind: 'text' | 'number' | 'checkbox' | 'select';
  options?: string[];
  readonly?: boolean;                               // FL-92: immer gesperrt
  hint?: string;                                    // FL-92: Tooltip, aria-description
  initial?: string | number | boolean | null;      // FL-92: Ausgangswert, Grundlage von is-changed
}
interface BlueprintNodeData { /* … */ compact?: boolean }                  // FL-96
interface BlueprintOptions { /* … */ valuesInReadonly?: boolean }         // FL-94, Default false

// src/plugins/layout, src/layout/layered.ts
interface LayoutPluginOptions { /* … */ allowReadonly?: boolean; frameFlow?: LayoutDirection }
interface FlowLayoutOptions { /* … */ frameFlow?: LayoutDirection }
interface LayoutOptions { /* … */ frameFlow?: LayoutDirection }
type LayoutWarningCode = /* … */ | 'readonly';
// src/plugins/format/validate.ts
type ValidationCode = /* … */ | 'parent-ref';
```

DOM und Tokens: `.flowit-bp-field.is-changed`, `[data-flowit-changed]` am Node, `.flowit-bp.is-compact`,
`--flowit-bp-changed`. Kein neues Event.

So nutzt die Workflow-Oberfläche (thinking-core Phase 3.5) das Ergebnis:

```js
createFlow(el, {
  readonly: true,
  plugins: [
    blueprint({ pinTypes, reroute: false, valuesInReadonly: true }),
    comment(), status(), controls({ showLock: false }), minimap(),
    layout({ direction: 'LR', frameFlow: 'TB', allowReadonly: true }),
  ],
  ...doc,
});
await flow.layout();
```

---

## 4. PR-Schnitt P55..P60

| PR | Inhalt | Dateien (Grenzen) | Tests | hängt ab von |
|---|---|---|---|---|
| P55 | Plan Etappe 6 (dieses Dokument), Verweise in `docs/plan.md` §2/§3 und `CLAUDE.md` | nur Doku | – | – |
| P56 | FL-92, FL-93; Demo `examples/workflow-blueprint/` mit eingefrorenem `rechnungsfreigabe.blueprint.json` | `src/types.ts` (`HandleDef.description`, `BlueprintField`), `src/render/handles.ts` (nur `description`), `src/blueprint/node.ts`, `src/css/blueprint.css`, `scripts/size.mjs` (CSS-Budget), `examples/workflow-blueprint/{index.html,rechnungsfreigabe.blueprint.json,SOURCE}`, `examples/index.html` (Eintrag), `docs/blueprint.md`, `docs/theming.md` (Token), `llms-full.txt`, `skills/flowit/…` | Unit `src/blueprint/node.test.ts` (neu, happy-dom): `readonly` → `disabled`; `hint` → `title` am Wrapper und `aria-description`; `is-changed` an bei Abweichung, aus beim Zurücksetzen, fehlender Wert zeigt `initial`; Zähler 0 → kein Attribut; Handle-`title` = `description ?? label`. E2E `tests/e2e/workflow-blueprint.spec.ts`: Feld am Node `#const:LIMIT` zeigt 10000, Eingabe 15000 → `is-changed` und `data-flowit-changed="1"`, zurück auf 10000 → beides weg; ein Feld mit `readonly` ist nicht editierbar und sein Wrapper trägt den `hint` als `title`; **Fork-Kanten gezählt** (alle Zweige der Fork `rechnung/fork:…` im DOM, M1), Ziehen eines weiteren Zweigs bei `maxConnections` = Zahl der Zweige wird abgelehnt und lässt alle Kanten stehen (M2/M3); Light und Dark | P55 |
| P57 | FL-94: Nur-Lese-Semantik der Felder, `valuesInReadonly`, Reroute-Sperre, `layout({ allowReadonly })`, Warnung `readonly` | `src/blueprint/index.ts`, `src/blueprint/node.ts`, `src/blueprint/reroute.ts`, `src/types.ts` (nur `BlueprintOptions.valuesInReadonly`), `src/plugins/layout/index.ts`, `src/layout/layered.ts` (nur `LayoutWarningCode`), `examples/workflow-blueprint/readonly.html`, `docs/blueprint.md`, `docs/layout.md`, `docs/api.md` (Zeile `readonly`), `llms-full.txt`, `skills/flowit/…` | **Beginnt mit dem fehlschlagenden Test aus M4** (`readonly` ohne Option → Feld `disabled`; heute bedienbar). E2E `tests/e2e/workflow-blueprint-readonly.spec.ts`: ohne Option alle Felder `disabled`, Eingabe erzeugt kein `changes`; mit `valuesInReadonly` genau die Felder ohne `readonly` bedienbar, Drag/Connect/Delete/Reroute-Doppelklick weiter wirkungslos (Literal: Positionen, Kanten- und Node-Zahl unverändert); `setReadonly(false)` und zurück schaltet `disabled` ohne Neuaufbau (Fokus bleibt); `flow.layout()` mit `allowReadonly` bewegt Nodes, ohne liefert `changed: 0` und Warnung `readonly`; `Mod+Shift+L` bleibt gesperrt. Unit: Reroute im Nur-Lese-Modus (M6) in `reroute.test.ts` | P56 |
| P58 | FL-95: `parentId` im Store, Rahmen per `parentId` im Layout, `frameFlow`, `parent-ref` | `src/types.ts` (Doku `parentId`), `src/store/store.ts`, `src/store/changes.ts`, `src/store/serialize.ts`, `src/layout/document.ts`, `src/layout/layered.ts`, `src/plugins/layout/index.ts`, `src/plugins/comment/index.ts` + `frame.ts` (nur Mitglieder lesen), `src/plugins/format/validate.ts`, `schema/flowit.schema.json`, `examples/workflow-blueprint/frames.html`, `docs/layout.md`, `docs/format.md`, `docs/plugins.md` (comment), `llms-full.txt`, `skills/flowit/…` | Unit `store.test.ts`: `parentId` übersteht `fromJSON`/`toJSON` und `node.update` (Rückweg M7). Unit `layered.test.ts` und `document.test.ts` (neu): die fünf Rahmen der Rechnungsfreigabe (Fixture aus P56, alle Positionen `{0,0}`) liegen mit `frameFlow: 'TB'` untereinander in Exec-Reihenfolge, jeder Node ganz in seinem Rahmen (literal je Node), keine Überlappung zweier Rahmen, `#input` außerhalb aller Rahmen; ein Datendraht von Abschnitt 1 nach 4 ändert die Reihenfolge nicht; ohne `parentId` bleibt das heutige geometrische Ergebnis (bestehende Tests unverändert grün). Unit `validate.test.ts`: `parent-ref` für unbekannt, selbst, Kreis; kein Fehler für einen Nicht-Rahmen. E2E `tests/e2e/workflow-blueprint-frames.spec.ts`: Layout an der Demo, Rahmen-Rechtecke enthalten ihre Mitglieder, Drag eines Rahmens nimmt Mitglieder per `parentId` mit; Screenshot Light/Dark (nur mit `FLOWIT_DOC_SHOTS=1`) | P56 |
| P59 | FL-96: kompakte Nodes | `src/blueprint/node.ts`, `src/css/blueprint.css`, `src/types.ts` (nur `BlueprintNodeData.compact`), `src/layout/document.ts` und `src/layout/layered.ts` (nur Schätzungen), `src/plugins/export/svg.ts` (+ `model.ts`), `scripts/size.mjs` (Budget `export`), `examples/workflow-blueprint/compact.html`, `docs/blueprint.md`, `docs/export.md`, `llms-full.txt`, `skills/flowit/…` | Unit `node.test.ts`: kein `.flowit-bp-header`, Titel im Körper, Pins wie ohne `compact`; `export.test.ts`: SVG ohne Kopf-Pfad, Titel mittig; Schätzung des Ankers ohne Kopf. E2E `tests/e2e/workflow-blueprint-compact.spec.ts`: `>`, `??`, `NICHT` kompakt, Verbinden wie sonst, Höhe kleiner als derselbe Node ohne `compact`; Screenshot Light/Dark | P56 (parallel zu P58; beide berühren `document.ts`/`layered.ts` an getrennten Stellen, wer später merged, holt `origin/main` per Merge) |
| P60 | Doku, CHANGELOG, Release **0.7.0** (Go-Module unverändert) | wie P54: `CHANGELOG.md`, `package.json`, `README.md`, `docs/plan.md` (Status), dieses Dokument (Status), `llms-full.txt`/Skill (Abgleich), Fixture durch das Golden aus thinking-core PR2 ersetzt (falls noch vorläufig) | `npm run check`, `npm run e2e` (beide Läufe), Budgets | P56..P59 |

**Fixture.** `examples/workflow-blueprint/rechnungsfreigabe.blueprint.json` ist die Ausgabe von thinking-core
`GET /v1/workflows/<id>/diagram?format=blueprint` für das Leitbeispiel (Golden
`workflow/diagram/testdata/rechnungsfreigabe.blueprint.golden.json` aus thinking-core PR2), byte-gleich kopiert. JSON hat
keine Kommentare; die Herkunft steht deshalb in `examples/workflow-blueprint/SOURCE` (Repository, Commit, Pfad,
`blueprint_version`), wie thinking-core es für seine Kopie von `flowit.schema.json` hält. Ist PR2 bei Beginn von P56
nicht gemergt, baut P56 die Fixture von Hand nach thinking-core `phase3.md` §3 (Ids, Pins, die vier Felder,
`maxConnections` an der Fork) und vermerkt in `SOURCE` „vorläufig, von Hand“; die E2E-Tests prüfen nur, was dort
literal festgelegt ist (`#const:LIMIT` = 10000, `prüfung/approval:finance` `a:ttl` = `2d`, `rechnung/fork:1` `a:timeout`
= `10m`, `zahlung/wait:signal zahlungseingang#timeout` `a:1` = `30d`, die Fork-Zweige). P60 ersetzt sie durch das Golden;
ein Release mit vorläufiger Fixture gibt es nicht.

**Demos.** Je PR eine eigene Seite (FL-26) im gemeinsamen Ordner `examples/workflow-blueprint/`, alle laden dieselbe
Fixture: `index.html` (P56, Felder und Tooltips, editierbar), `readonly.html` (P57, Ansicht wie die Workflow-Oberfläche),
`frames.html` (P58, Abschnitte untereinander), `compact.html` (P59). Jede mit Demo-Shell, Light/Dark-Umschalter und
`<html lang="de">`.

Dateigrenzen und Reihenfolge: P56 legt die Fixture und die Verträge an; P57 und P58 ändern beide `src/plugins/layout/index.ts`
(P57: `allowReadonly`, P58: `frameFlow`) und laufen deshalb nacheinander (P57 zuerst, klein). P59 läuft parallel zu P58.
`src/types.ts` ändern P56 (Hauptteil), P57, P58 und P59 nur an den genannten Feldern; wer eine weitere Stelle braucht,
meldet es (Regel aus `CLAUDE.md`).

---

## 5. Größenbudget

Spielraum heute (0.6.2, gzip): Core 1,8 kB, IIFE gesamt 1,3 kB, CSS 0,15 kB, `blueprint` 1,2 kB, `layout` 0,55 kB,
`export` 0,18 kB, `format` 0,84 kB.

| PR | Wächst | Schätzung | Budget |
|---|---|---|---|
| P56 | `blueprint` (Felder, Zähler), Core (`description` in `handles.ts`), CSS (`is-changed`, `disabled`, Token) | +0,4 / +0,05 / +0,2 kB | **CSS 7 → 8 kB** (`scripts/size.mjs`, ein Kommentar mit Grund); Rest passt |
| P57 | `blueprint` (Fabrik, Effekt), `layout` (Option, Warnung) | +0,2 / +0,1 kB | passt |
| P58 | Core (`parentId` in Store/Serialisierung), `layout` (`parentId`, `frameFlow`), `format` (`parent-ref`), `comment` | +0,1 / +0,3 / +0,1 / +0,05 kB | `layout` knapp: wird 7 kB überschritten, **`layout` 7 → 8 kB** im selben PR mit Messwert |
| P59 | `blueprint`, CSS, `export` (kompakter Pfad) | +0,15 / +0,1 / +0,2 kB | **`export` 6 → 7 kB** |
| P60 | IIFE gesamt (Summe) | ca. +1,5 kB | **IIFE gesamt 85 → 87 kB** (FL-77: Wachstum ist in Ordnung), sobald ein PR die 85 kB reißt, in diesem PR |

Jede Anhebung steht als Kommentar in `scripts/size.mjs` mit Datum, Grund und Messwert (wie bei 0.6.2). Core-ESM und
Core-IIFE (32 kB) bleiben.

---

## 6. `llms-full.txt` und Skill

Jeder PR zieht nach, was er an Optionen, Attributen, Tokens oder Verhalten ändert (`src/llms.test.ts` erzwingt Plugins,
Events und Web-Component-Attribute; diese Etappe fügt keine hinzu, den Rest prüft das Review):

- `llms-full.txt` §8.1 Blueprint: Feld `{ pin, kind, options?, readonly?, hint?, initial? }`, `is-changed`,
  `data-flowit-changed`; Pin `description`; `valuesInReadonly`; `compact`. Abschnitt Layout: `frameFlow`,
  `allowReadonly`, Warnung `readonly`, `parentId` an Rahmen. Abschnitt Format/`validate`: `parent-ref`. Zeile
  „Cardinality“: Hinweis, dass ein Exec-Ausgang mit mehreren Zweigen (Fork) `maxConnections` braucht, weil
  `replaceOnMax` sonst alle Zweige ersetzt (M2).
- `skills/flowit/SKILL.md` „Rules“: Nur-Lese-Ansicht mit änderbaren Werten = `readonly` + `valuesInReadonly` +
  `controls({ showLock: false })`, Änderungen aus `values` gegen `initial` ableiten, nicht Events zählen (M4: ein
  `node.update` je Tastendruck).
- `skills/flowit/reference/recipes.md`: neues Rezept **(n) Read-only workflow view with editable values and sections**
  (P57 legt es an, P58 ergänzt Rahmen per `parentId` und `frameFlow`); `examples/agent-recipes/` bekommt das passende
  Beispiel, `tests/e2e/agent-recipes.spec.ts` lädt es.

---

## 7. Release 0.7.0

Minor, weil sich sichtbares Verhalten ändert: Felder sind im Nur-Lese-Modus gesperrt (vorher bedienbar), Reroute im
Nur-Lese-Modus entfällt, `flow.layout()` meldet `readonly`, `parentId` wird gespeichert. CHANGELOG nennt das unter
„Geändert“ mit dem Weg zurück (`valuesInReadonly: true` für das alte Verhalten der Felder, soweit sie nicht `readonly`
sind). Go-Module unverändert (`go/engine` und `go/engine/ws` v0.3.0, keine Tags); `flowjson.Node` in Go kennt
`parentId` nicht, der Lauf braucht es nicht (Kap. 8). Vor dem Tag: `npm run check`, `npm run e2e`, Fixture = Golden
aus thinking-core. thinking-core vendort danach `dist` 0.7.0 mit `SOURCE` (Tag, Commit) und aktualisiert seine
Schema-Kopie (thinking-core D7, D9).

Status:

| PR | Status | PR-Nr. |
|---|---|---|
| P55 | gemergt | #81 |
| P56 | gemergt | #82 |
| P57 | gemergt | #83 |
| P61 | gemergt (Etappe 7, React-App und `go/server`, siehe [`plan-etappe7.md`](plan-etappe7.md)) | #84 |
| – | Biome-Format in `web/app/e2e` | #85 |
| P59 | gemergt | #86 |
| P58 | gemergt | #87 |
| P60 | dieser PR (Doku, CHANGELOG, Version 0.7.0) | – |
| – | Release 0.7.0 (Tag `v0.7.0` nach dem Merge von P60; Go-Module unverändert `go/engine` und `go/engine/ws` v0.3.0, `go/server` neu und ohne Tag) | – |

Abweichungen in P56:

- **CSS-Budget 8 kB wie geplant:** `flowit.css` liegt bei 6,94 kB gzip, also noch unter 7 kB; die Anhebung kommt
  trotzdem jetzt, damit P57 und P59 nicht an 60 Byte Spielraum hängen.
- **Fork in der Fixture:** Das Golden der Rechnungsfreigabe hat an der Fork nur einen Zweig mit Anker-Aufruf
  (`anschreiben`), also `maxConnections` 1. Damit gilt dort M2, nicht M3: Ein weiterer Zweig im editierbaren Editor
  wird nicht abgelehnt, er **ersetzt** den bestehenden (`replaceOnMax`). Der E2E-Test hält das fest und prüft daneben,
  dass alle Fork-Kanten der Fixture im DOM stehen (M1). Für thinking-core heißt das: „`maxConnections` = Zahl der
  Zweige“ schützt eine Fork mit einem Zweig nicht. In der Nur-Lese-Ansicht (P57) gibt es kein Verbinden, die
  Workflow-Oberfläche ist also nicht betroffen; ein editierbarer Host braucht an der Fork `maxConnections` ≥ 2.
- **Gesperrtes Feld in der Demo:** Das Golden hat kein gesperrtes Feld. Die Demo fügt einen eigenen Node „Gesperrt“
  mit `readonly` und `hint` hinzu, damit die Fixture byte-gleich bleibt.

Abweichungen in P58:

- **Vier Rahmen statt fünf:** Das Golden der Rechnungsfreigabe hat vier Abschnitte (`prüfung`, `rechnung`, `versand`,
  `zahlung`) und noch keine Rahmen. Demo (`frames.html`) und Tests legen sie selbst an, die Fixture bleibt byte-gleich.
  Regel: ein `comment`-Node je Id-Präfix vor dem ersten `/`, alle an `{0,0}`; ein Datenknoten `#<Verbraucher>#<pin>`
  gehört zum Abschnitt seines Verbrauchers; `#input`, `#const:*`, `#var:*` und `/agent:klassifizieren` bleiben außerhalb.
  thinking-core kann dieselbe Regel beim Erzeugen anwenden.
- **Rahmen-Modus statt Mischung** (Ergänzung zu FL-95, nach Review): Trägt irgendein Node ein `parentId` auf einen
  vorhandenen Rahmen, gilt im Layout und beim Rahmen-Drag (`comment`) nur noch `parentId`, keine Geometrie, auch nicht
  für leere Rahmen. Bei Startpositionen `{0,0}` liegt jeder kleine Node geometrisch in jedem Rahmen; `#input` wäre sonst
  in einem Rahmen gelandet (auch in einem leeren Abschnitt). Ohne `parentId` im Dokument bleibt alles geometrisch,
  bestehende Tests unverändert grün. Der Plantext „Vereinigung mit der Geometrie“ für den Drag entfällt damit.
- **`frameFlow` ohne Exec-Kanten:** Bleibt auf der Wurzelebene keine Exec-Kante, zählen dort alle Kanten (sonst lägen
  die Rahmen eines Graphen aus Standard-Nodes nebeneinander).
- **Löschen eines Rahmens löscht `parentId` der Mitglieder** (statt es stehen zu lassen): `expandCascade` in
  `store/changes.ts` ergänzt je bleibendem Kind ein `node.update` mit `parentId: undefined` vor dem `node.remove`, im
  selben ChangeSet; Undo stellt beides her. Gilt für jeden entfernten Eltern-Node, nicht nur Rahmen.
- **Datendraht im Test von Abschnitt 4 nach 1** (statt 1 nach 4), mit `zahlung` zuerst im Dokument: Ein Draht in
  Ablaufrichtung verschiebt auch ohne den Exec-Filter nichts, der Test würde also nichts prüfen. Der rückwärtige Draht
  dreht ohne Filter die Rahmen (Gegenprobe im Test von `layered.test.ts` festgehalten).
- **`layout`-Budget nicht angehoben:** `layout` 6,57 → 6,80 kB (mit P59), bleibt unter 7 kB. **IIFE gesamt 84,48 →
  85,09 kB** (P58 allein), mit P59 zusammen 85,42 kB: P58 reißt 85 kB, deshalb hebt P58 (statt P60) das Budget nach
  Kap. 5 auf **87 kB** (`scripts/size.mjs`, Kommentar mit Messwert).
- **`validate`:** ein `parentId`, das kein String ist, meldet `bad-field` (wie die anderen Felder).
- **Builder:** `graph().toJSON()` setzt Rahmen ohne Größe auf `frame: false` (`format/builder.ts`, unverändert), dort
  wirkt `parentId` deshalb nicht; `layoutInput({ positions: false })` ordnet `parentId` aber zu (Unit-Test).
- **Rezept (n)** heißt jetzt „… with editable values and sections“ und zeigt zwei Rahmen; `tests/e2e/agent-recipes.spec.ts`
  prüft Lage und Mitglieder.

Abweichungen in P59:

- **Fixture setzt `compact` schon:** Das Golden aus thinking-core trägt `compact: true` an 11 Nodes (die vier
  Abschnitte, `>` an `#…#cond`, `Standard (??)` an `#…#timeout`, `#const:LIMIT`, `#var:text` und die drei
  Text-Ausdrücke). `compact.html` setzt deshalb beim Laden nichts, sondern zeigt die Fixture, wie sie ist, und fügt nur
  einen eigenen Node `NICHT` hinzu (Fixture byte-gleich); ein Schalter nimmt `compact` zum Vergleich weg. Folge: Auch
  `index.html` und `readonly.html` (P56, P57) zeigen diese Nodes jetzt kompakt; ihre Tests bleiben grün.
- **Budget `export` 6 → 7 kB wie geplant:** erst mit dem Review (Titel mittig zwischen den Spalten, Breite der
  Spalten wie im DOM) überschritten, 6,11 kB gzip (vorher 5,84). IIFE gesamt 84,81 kB (vorher 84,48), bleibt bei 85 kB.
- **Schema:** `compact` steht nicht in `schema/flowit.schema.json` (`BlueprintNodeData` erlaubt weitere Schlüssel, das
  Laden ist also nicht betroffen); die Datei gehört nicht zu P59, Beschreibung bei Gelegenheit (P60) nachtragen.
- **Test der Anker-Schätzung in `layered.test.ts`** statt in einem neuen `document.test.ts`, das P58 anlegt.

Abweichungen in P60:

- **FL-95 in Kap. 2 an die umgesetzte Fassung angeglichen** (Rahmen-Modus statt Mischung mit der Geometrie, Kaskade
  beim Löschen statt stehenbleibendem `parentId`, `frameFlow` ohne Exec-Kanten, `bad-field`), statt nur auf die
  Abweichungen in P58 zu verweisen: Die Zeile ist die Entscheidung, auf die sich Doku und thinking-core beziehen; der
  alte Wortlaut hätte das Gegenteil des Verhaltens beschrieben. Der Hergang steht weiter unter „Abweichungen in P58“.
- **Fixture nicht byte-gleich mit dem Golden:** `rechnungsfreigabe.blueprint.json` ist inhaltlich gleich mit
  thinking-core `workflow/diagram/testdata/rechnungsfreigabe.blueprint.golden.json` (gleiche Daten nach `JSON.parse`),
  aber seit P56 von Biome formatiert: die fünf Arrays `"positions": ["before", "after"]` stehen auf einer Zeile statt auf
  vier (`cmp`: erster Unterschied Byte 1967, Zeile 72). `biome format` des Goldens ergibt genau die Fixture. P60 ersetzt
  die Fixture nicht (sie fiele sonst durch `biome check`). Entscheidung: `SOURCE` sagt jetzt „JSON-identical“ statt
  „byte-identical“ (geprüft gegen thinking-core main 9923651; das Golden ist seit #179 unverändert).
- **Schema:** `compact` in `BlueprintNodeData` beschrieben (aus P59); dazu die Texte von `BlueprintNodeData`, `title`,
  `subtitle`, `icon`, `BlueprintColor` (Rand bei `compact`) und `CommentData` (Rahmen-Drag im Rahmen-Modus, aus P58).
  **Zusätzlich:** Das Schema lehnte die Fixture ab (69 Fehler mit Ajv 2020: `description` am Pin, `initial` und `src`
  am Feld; `BlueprintPin` und `BlueprintField` hatten `additionalProperties: false`, P56 hatte das Schema nicht
  angefasst). Neu `BlueprintPin.description`, `BlueprintField.readonly`/`hint`/`initial`, und `BlueprintField` erlaubt
  weitere Schlüssel (FL-92: unbekannte Schlüssel am Feld bleiben erhalten). Danach ist `blueprint` der Fixture gültig.
  Ein Test dafür fehlt noch (z. B. in `src/plugins/format/builder.test.ts`, gehört nicht zu P60).
- **`llms-full.txt`:** Hinweis zur Fork an der Zeile „Cardinality“ (Kap. 6, M2) nachgetragen, ebenso in der
  Blueprint-Regel von `skills/flowit/SKILL.md`; `HandleDef` nennt `description` (aus P56).
- **README:** Größenbudget-Zeile war seit 0.2.0 nicht nachgezogen (Core 28, IIFE 70, CSS 7 kB), jetzt die Werte aus
  `scripts/size.mjs`; Zeile „Neu in 0.7.0“ mit den vier Demos unter `examples/workflow-blueprint/`.
- **Größen 0.7.0** (gzip, `npm run size`): Core-ESM 30,41/32 kB, IIFE gesamt 85,41/87 kB, CSS 7,01/8 kB, Core-IIFE
  31,55/32 kB, `blueprint` 8,28/9 kB, `layout` 6,80/7 kB, `export` 6,11/7 kB, `format` 9,60/10 kB, `comment` 3,32/6 kB.

---

## 8. Ausblick (nicht geplant)

- `validate`-Code für Kardinalität (`pin-max`: mehr Kanten an einem Pin als `maxConnections`); thinking-core prüft die
  Fork-Invariante bis dahin selbst.
- `parentId` in Go `flowjson.Node` (für Go-Hosts, die Blueprint-Dokumente umschreiben).
- Runner-Transport mit eigener `connect`-Funktion (Bearer-Header statt `EventSource`); erst, wenn ein zweiter Host ihn
  braucht. Die Workflow-Oberfläche legt `RunMessage`s selbst per `setNodeStatus`/`setEdgeStatus` auf.
- Gruppen mit relativen Positionen (`parentId` auf einen Gruppen-Node), Einklappen.
- Zusammenfassen der `node.update` je Tastendruck zu einem Undo-Schritt je Feld-Fokus.

---

## 9. Fragen an den Benutzer (offen)

| # | Frage | Empfehlung |
|---|---|---|
| 1 | `parentId` im Store behalten (Core-Änderung, FL-42 hatte Rahmen „rein geometrisch“ entschieden) oder Zugehörigkeit nur über `data.frame` am Node (nur Plugin)? | `parentId`: ist schon Teil von Format, Schema und Clipboard, M7 zeigt, dass es heute still verloren geht; Positionen bleiben absolut, deshalb ohne die Kosten, die FL-42 vermeiden wollte. |
| 2 | `frameFlow` als `LayoutDirection` oder nur `'TB'`? | `LayoutDirection`: gleicher Code, keine Sonderfall-Prüfung; getestet wird `TB`. |
| 3 | Budgets anheben (CSS 8 kB, `export` 7 kB, ggf. `layout` 8 kB, IIFE 87 kB)? | Ja, je im PR mit Messwert; CSS und `export` haben heute 0,15 bzw. 0,18 kB Spielraum. |
| 4 | P56 mit von Hand gebauter Fixture beginnen, falls thinking-core PR2 noch nicht gemergt ist? | Ja, mit `SOURCE` „vorläufig“; Release erst mit dem Golden. |

Abweichungen in P57:

- **Reroute im Nur-Lese-Modus (M6) im E2E statt in `reroute.test.ts`:** Der Unit-Test läuft ohne DOM, und
  `edgedblclick` entsteht erst aus einem echten Doppelklick. `tests/e2e/workflow-blueprint-readonly.spec.ts` prüft
  beides: nur lesend fügt der Doppelklick nichts ein, editierbar fügt derselbe Doppelklick einen Reroute ein.
- **Nebenbefund (Core, nicht behoben):** An einer kurzen Edge (unter etwa 90 px auf dem Schirm) decken nach dem ersten
  Klick die Griffe zum Umhängen der nun ausgewählten Edge ihre Mitte ab; der zweite Klick wird dann `panedblclick`
  statt `edgedblclick`, ein Reroute lässt sich dort nicht per Doppelklick einfügen. Gemessen an der Rechnungsfreigabe
  nach `fitView` (fast alle Exec-Kanten 82 px).
