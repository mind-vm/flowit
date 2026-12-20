# Plan Etappe 7: React-App mit Tailwind/shadcn, Go-Server über Connect RPC

**Stand:** 19.12.2026 · Fortsetzung von [`plan-etappe6.md`](plan-etappe6.md) (FL-92..FL-96, P55..P60). Regeln,
Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten für die Bibliothek unverändert; dieses Dokument ergänzt
Entscheidungen FL-97.. und den PR-Schnitt P61..

Ziel ist eine Anwendung um Flowit herum: Flows verwalten, bearbeiten und auf dem Server ausführen. Die Oberfläche läuft
in React (Vite, TanStack Router, Tailwind, shadcn/ui), der Server in Go und ist über Connect RPC angebunden. Die
Bibliothek selbst wird **nicht** nach React umgeschrieben: Kern, Plugins, Web Component und Go-Engine bleiben, wie sie
sind. Kein PR dieser Etappe ändert Semantik oder Laufprotokoll der Engine (FL-83 greift nicht), `go/engine` bleibt auf
v0.3.0.

---

## 1. Ausgangslage

| Teil | Stand (`main`, 0.6.2) | Folge |
|---|---|---|
| Kern `src/` | Framework-frei, imperativ, ein Store mit Change-Objekten, Signale (`@preact/signals-core`), 20 Plugins, 10.000 Nodes mit Culling und LOD | Bleibt. Ein Neuschreiben in React würde React Flow nachbauen und die Leistung bei vielen Nodes kosten. |
| Theming | Tokens `--flowit-*` mit Defaults auf `--tblr-*` (Tabler), Fallbacks ohne Tabler | Die App muss Tabler nicht laden: Sie setzt die `--tblr-*`-Variablen auf ihr eigenes Theme (FL-97). |
| Runner | Transporte `local`, `sse`, `websocket` oder eine eigene Funktion `(req, sink) => { stop, step, resume, close }` | Connect passt als eigener Transport, ohne Änderung am Plugin (FL-100). |
| Go-Engine | `go/engine` mit `sse` und `ws`, Beispielserver `flowit-run` ohne Speicher | Neues Modul `go/server`: Speicher, Katalog, Connect-Dienste (FL-99..FL-102). |
| Demos | `examples/full` ist die Gesamtdemo (Tabler, `localStorage`) | Die App übernimmt deren Aufbau (Palette, Fläche, Inspector) mit Server-Speicher. |

---

## 2. Entscheidungen FL-97..FL-102

| Nr. | Entscheidung |
|---|---|
| FL-97 | **Kern bleibt Vanilla, React über einen Adapter.** `web/react` (`@mind-vm/flowit-react`): `<Flowit options onReady>` baut den Editor in `useLayoutEffect` und baut ihn im Cleanup ab (StrictMode-fest). `options` gelten beim Aufbau; ein neuer Aufbau geht über `key`, laufende Änderungen über die Flow-API. Das Dokument bleibt im Flowit-Store, React liest per Event (`useFlowState`, `useSelection`, `useHistoryState`, `useRunnerState`, `useFlowEvent`) und schreibt über Changes, nie über Props. `<FlowitProvider>` teilt die Instanz mit Geschwistern (`useFlow`). `reactNodeType(Component)` rendert den Inhalt eines Nodes als **Portal** im Baum von `<Flowit>`, damit React-Nodes den Kontext der App sehen; Handles platziert weiter der Core. Für sehr große Flows bleiben DOM-Renderer die Wahl. **Oberfläche:** Tailwind v4 als Basis, shadcn/ui nur für die App-Hülle (Dialog, Menü, Tabs, Sheet, Formular, Toasts), als Quelltext in `web/app/src/components/ui`. Die Fläche behält `flowit.css`; `web/app/src/flowit-theme.css` setzt die `--tblr-*`-Variablen, die Flowit liest, auf die shadcn-Variablen (Kern und alle Plugins folgen ohne eigene Regeln). `flowit.css` ist ungeschichtet und schlägt damit Tailwinds Ebenen; Regeln für Flowit-Elemente stehen deshalb ungeschichtet. Dark Mode: `.dark` (shadcn) und `data-bs-theme="dark"` (Flowit) zusammen am `<html>`, gesetzt vor dem ersten Paint. |
| FL-98 | **App `web/app`:** Vite, React 19, TanStack Router (dateibasiert, `src/routes`, erzeugter `routeTree.gen.ts` eingecheckt), TanStack Query über `@connectrpc/connect-query`. Routen: `/` → `/flows` (Liste, Anlegen, Umbenennen, Löschen), `/flows/$flowId` (Editor; der Loader lädt Flow und Katalog vor dem Aufbau). Im Dev-Server leitet Vite `/flowit.v1.*` an den Go-Server weiter (gleicher Origin, kein CORS); in Produktion liefert der Go-Server die gebaute App aus (`-static`). `npm`-Workspace `web/` mit eigenem Lockfile, damit die Bibliothek ihre einzige Runtime-Abhängigkeit und ihr Lockfile behält. Die Bibliothek kommt als `file:../..` (gebautes `dist/`, wie ein externer Nutzer). |
| FL-99 | **API über Connect RPC**, Vertrag in `proto/flowit/v1/flowit.proto`, `buf lint` (STANDARD), Codegen mit `buf generate` nach `go/server/gen` (protoc-gen-go, protoc-gen-connect-go über `go tool`) und `web/app/src/gen` (protoc-gen-es v2). Erzeugter Code ist eingecheckt; `npm run check` in `web/` prüft, dass er aktuell ist. Dienste: `FlowService` (List, Get, Create, Update, Delete), `CatalogService` (GetCatalog), `RunService` (StartRun, ControlRun). **Das Flow-Dokument geht als FlowJSON-Text durch** (`document_json`, `flow_json`): `schema/flowit.schema.json` bleibt die einzige Wahrheit, unbekannte Felder bleiben erhalten (`flowjson.Parse`), kein zweites Schema in Protobuf. Der Server prüft nur, dass es gültiges FlowJSON ist. Browser sprechen Connect über HTTP/1.1 oder HTTP/2; der Server nimmt auch gRPC und gRPC-Web an (h2c, `http.Protocols`). `connectrpc.com/connect` v1.19.x, weil neuere Versionen Go 1.25+ verlangen (FL-86: Go ≥ 1.24). |
| FL-100 | **Läufe:** `StartRun` ist ein **Server-Stream** des Laufprotokolls, `ControlRun` ein unärer Rückkanal (stop, step, resume). Bidirektionales Streaming geht in Browsern mit Connect nicht; der Schnitt entspricht ohnehin `sse` mit `controlUrl` (FL-85): Lauf-ID vom Client (P49), ein Steuerbefehl wartet bis 5 s auf einen noch nicht gestarteten Lauf, Abbruch des Clients stoppt den Lauf, Unter-Flows kommen mit dem Lauf (`flow.flows`, `engine.TakeBundle`). `RunMessage` ist 1:1 `go/engine/protocol.go` (Feldnamen, `type` und `status` als Text, `value` als `google.protobuf.Value`, immer gesetzt bei `node.output`); die App übersetzt zurück (`fromProto`), der Runner prüft wie bei SSE mit `isRunMessage`. Der Adapter liefert dafür `streamTransport({ start, control })`: Nachrichten aus einem `AsyncIterable`, Ende ohne `run.end`/`run.error` = `connection lost`, gescheiterter Befehl = `control failed: …` bzw. `stopped`. |
| FL-101 | **Speicher:** `go/server/store`, eine Datei je Flow (`<id>.json`, atomar über Umbenennen), ohne Verzeichnis nur im Speicher (Tests, Demo). Das Dokument wird kompakt gespeichert, Felder und Reihenfolge bleiben. Eine Datenbank (SQLite, Postgres) erfüllt später dasselbe Interface. **Autospeichern** in der App: 800 ms nach der letzten nicht transienten Änderung (`changes` mit `transient: false`; Auswahl und Laufstatus sind keine Changes), sofort mit Strg/Cmd+S und beim Verlassen des Editors; das Dokument wird erst beim Speichern gelesen (`toJSON`). Der Cache des Flows wird mit der Antwort nachgezogen, damit Zurücknavigieren den gespeicherten Stand zeigt. |
| FL-102 | **Bausteine vom Server:** `go/server/catalog` hält die Node-Typen der Engine (Name = `data.op`) und dazu die Vorlagen der Blueprint-Palette (Pins, Felder, Ausgangswerte) und die Pin-Typen (`catalog.json`). Die App baut daraus Seitenleiste und Suchmenü (`blueprint({ pinTypes, palette })`). Ein Test prüft, dass jede Vorlage einen Node-Typ hat und jeder Pin-Typ bekannt ist, ein zweiter führt die Beispiel-Flows aus. Leerer Speicher bekommt die Beispiel-Flows aus `catalog/seed/`. |

---

## 3. Aufbau

```
proto/flowit/v1/flowit.proto       Vertrag (FL-99); buf.yaml, buf.gen.yaml im Wurzelverzeichnis
go/server/                         Go-Modul github.com/mind-vm/flowit/go/server (go.work)
  api/                             FlowServer, CatalogServer, RunServer, Handler
  catalog/                         Node-Typen, catalog.json, seed/*.json
  store/                           Datei-Speicher
  cmd/flowit-server/               Server: Connect-Dienste, /healthz, -static (SPA-Fallback), h2c
  gen/                             erzeugt (buf)
web/                               npm-Workspace (eigenes Lockfile)
  react/                           @mind-vm/flowit-react: Flowit, Provider, Hooks, reactNodeType, reactEdgeLabel, streamTransport
  app/                             @mind-vm/flowit-app
    src/routes/                    TanStack Router (dateibasiert)
    src/editor/                    Editor, Palette, Inspector, RunPanel, Autospeichern, Plugin-Satz
    src/components/ui/             shadcn/ui (Quelltext)
    src/lib/                       Connect-Clients, Run-Transport, Theme
    src/flowit-theme.css           Brücke shadcn → --tblr-* → --flowit-*
    src/gen/                       erzeugt (buf)
    e2e/                           Playwright gegen Go-Server + Vite
```

## 4. Befehle

```sh
npm ci && npm run build                # Bibliothek (dist/), die App nutzt sie
cd web && npm ci                       # Adapter und App
go run ./go/server/cmd/flowit-server   # API auf 127.0.0.1:8788, Flows unter ./data
cd web && npm run dev                  # App auf 0.0.0.0:5318, Proxy auf FLOWIT_SERVER (Default 127.0.0.1:8788)
cd web && npm run check                # Codegen aktuell, buf lint, tsc, Vitest, Build
cd web/app && npm run e2e              # Playwright: startet Go-Server (im Speicher) und Vite selbst
cd web && npm run gen                  # nach Änderungen an proto/
# Produktion: App bauen, Server liefert sie aus
cd web && npm run build && cd .. && go run ./go/server/cmd/flowit-server -static web/app/dist
```

`npm run check` im Wurzelverzeichnis prüft wie bisher die Bibliothek und alle Go-Module unter `go/` (damit auch
`go/server`); Biome prüft auch `web/` (ohne erzeugten Code).

---

## 5. PR-Schnitt

| PR | Inhalt | Stand |
|---|---|---|
| P61 | Grundgerüst: Vertrag und Codegen, `go/server` (Speicher, Katalog, Connect-Dienste, Tests), `web/react` (Adapter, Tests), `web/app` (Liste, Editor, Ausführen auf der Go-Engine, Autospeichern, Dark Mode, Handy), E2E, CI-Build, Doku | dieser PR |
| P62 | Unter-Flows in der App: Subflow-Nodes verweisen auf gespeicherte Flows, `subflows`-Plugin mit `load` über `GetFlow`, Runner `resolve: true` | offen |
| P63 | Speicher in einer Datenbank (SQLite, `modernc.org/sqlite` ohne cgo, oder Postgres), Versionen eines Flows | offen |
| P64 | Anmeldung und mehrere Nutzer (Connect-Interceptor, Eigentümer je Flow), Läufe überleben das Schließen des Browsers (Lauf-Liste, erneut anhängen) | offen |
| P65 | Ein Binary: gebaute App per `embed.FS` im Server, Release-Artefakt | offen |
| P66 | Messung React-Nodes bei 1.000 bis 10.000 Nodes (`@perf`), ggf. Grenze in der Doku | offen |
| P67 | Kern: Dark-Fallbacks der Blueprint-Tönungen (`--tblr-<farbe>-lt`) im Kern statt in der Brücke der App | offen, berührt `src/css/blueprint.css` (Bibliotheks-Regeln) |

## 6. Risiken und offene Punkte

- **Zwei Wahrheiten vermeiden:** Auswahl, Verlauf und Dokument liegen im Store; die App spiegelt nur. Kontrollierte
  `nodes`/`edges`-Props wie bei React Flow gibt es bewusst nicht.
- **React-Nodes und Masse:** Ein Portal je Node kostet; Culling hängt sie ab, LOD versteckt Details. Messung in P66.
- **Codegen-Drift:** erzeugter Code ist eingecheckt, `web`-Check vergleicht ihn mit `buf generate`.
- **Connect-Version:** v1.19.x wegen Go 1.24 (FL-86); mit dem Anheben der Mindestversion auf neuere Versionen gehen.
- **Web Component und Tabler-Demos** bleiben gepflegt; die App ist ein weiterer Nutzer der Bibliothek, kein Ersatz.
