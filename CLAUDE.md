# Flowit

Vanilla-JS-Bibliothek für node-basierte Editoren (React-Flow-artig, plus Blueprint-Modus), passend zu Tabler UI.
Quelle TypeScript, ausgeliefert als ESM + IIFE (`window.Flowit`) + `flowit.css`.

- Konzept: `docs/fachkonzept.md`. **Plan, Architektur, Entscheidungen (FL-xx) und PR-Schnitt: `docs/plan.md`** – vor jeder Arbeit lesen; Etappe 2 (P22..): `docs/plan-etappe2.md`; Etappe 3 (P38..): `docs/plan-etappe3.md`; Etappe 4 (P46..): `docs/plan-etappe4.md`; Etappe 5 (P50..): `docs/plan-etappe5.md`; Etappe 6 (P55..): `docs/plan-etappe6.md`; Etappe 7 (P61.., React-App, `web/`, `go/server`, Connect RPC): `docs/plan-etappe7.md`; Etappe 8 (P68.., React-Flow-Lücken für Workflow-Editor und -Anzeige): `docs/plan-etappe8.md`; Etappe 9 (P75.., Netzwerke: Floating Edges, Netzwerk-Layout): `docs/plan-etappe9.md`; Etappe 10 (P80.., Live-Ansichten: Verkehr auf Kanten, Strichstärke, Themen): `docs/plan-etappe10.md`.
- Arbeitsweise: Teamlead plant, Subagenten setzen um; ein Thema = ein Worktree = ein PR. Kein Rebase/Force-Push, aktualisieren mit `git merge origin/main`.
- Tests, Lint und Checks laufen lokal vor jedem PR; GitHub Actions baut nur.
- Dev-Server an 0.0.0.0 binden, freien Port wählen, Link als `http://dolphin:<port>`.

## Befehle
- `npm ci` – Abhängigkeiten (im eigenen Worktree)
- `npm run dev` – Build-Watch + Vite, Port per `FLOWIT_PORT` (Default 5317), Demos unter `/examples/<name>/`
- `npm run build` – `dist/flowit.js`, `dist/flowit.iife.js`, `dist/flowit.core.iife.js`, `dist/plugins/<name>.iife.js`, `dist/integrity.json`, `dist/flowit.css`, `dist/themes/<name>.css`, `dist/types/`
- `npm run check` – Build, Biome, `tsc --noEmit`, Vitest, Größenbudget, `check:go`
- `npm run check:go` – `go vet ./...` und `go test ./...` in jedem Go-Modul unter `go/` (Go ≥ 1.24, FL-86); Argumente gehen an `go test`, z. B. `npm run check:go -- -race`
- `go.work` (Wurzelverzeichnis) verbindet die Go-Module: Im Repository nutzt `go/engine/ws` das Modul `go/engine` aus dem Arbeitsbaum; `GOWORK=off` baut gegen die veröffentlichten Versionen aus `go.mod` (Release-Prüfung, z. B. `cd go/engine && GOWORK=off go test ./...`)
- App (Etappe 7): `cd web && npm ci` (eigener Workspace, braucht das gebaute `dist/`), `npm run dev` (Vite an 0.0.0.0:5318, Proxy auf `FLOWIT_SERVER`, Default `127.0.0.1:8788`), `npm run check` (Codegen aktuell, `buf lint`, tsc, Vitest, Build), `npm run gen` nach Änderungen an `proto/`; `cd web/app && npm run e2e` startet Go-Server und Vite selbst. Server: `go run ./go/server/cmd/flowit-server` (`-static web/app/dist` liefert die gebaute App aus)
- `npm run e2e` – Playwright (nur Chromium; ist installiert, nicht `playwright install` ausführen). Zwei Läufe: Projekt `chromium` parallel, danach Projekte `perf` und `perf-10k` mit `--workers=1` (`tests/e2e/perf*.spec.ts` und alle mit `{ tag: '@perf' }` markierten 10k-Tests, auch in `lod`, `status`, `culling`). Neue Lastmessungen als `@perf` markieren; einzeln: `npx playwright test --project=perf-10k --workers=1 <spec>`. Schreibt außerhalb von `test-results/` nichts ins Repo; Doku-Screenshots (`docs/screenshots/…`) entstehen nur mit `FLOWIT_DOC_SHOTS=1 npm run e2e`

## Regeln für Subagenten
- Nur den eigenen PR aus `docs/plan.md` umsetzen; nur die dort genannten Dateien ändern. Brauchst du eine Änderung an einer fremden Datei (`types.ts`, `context.ts`, `flow.ts`), stoppe und melde es statt sie still zu ändern.
- Verträge stehen in `src/types.ts` und `src/context.ts` (Erweiterungspunkte, plan 1.8). Neue Features hängen sich dort ein, statt `flow.ts` zu ändern.
- Kein `innerHTML`/`outerHTML`/`insertAdjacentHTML` im Code unter `src/`; DOM über `src/render/dom.ts`. Kein `eval`, kein injiziertes `<style>` (CSP).
- Einzige Runtime-Abhängigkeit ist `@preact/signals-core`. Neue Runtime-Abhängigkeiten nur nach Rückfrage.
- Styles nur über `--flowit-*`-Tokens (Defaults auf `--tblr-*` mit Fallback) in der eigenen CSS-Partial; Klassen `flowit-*`, Zustände `is-*`, Opt-out `.nodrag/.nopan/.nowheel`.
- Während Gesten nie `class`/`style` an `.flowit` oder `.flowit-viewport` ändern (Tabler-Selektoren invalidieren den ganzen Teilbaum); Zustände auf Overlay, Node oder Edge, siehe `docs/performance.md`.
- Dokumentänderungen laufen immer als Change-Objekte durch den Store (plan 1.5), nie direkt am DOM.
- Tests: Unit neben dem Modul (`*.test.ts`), E2E je PR in `tests/e2e/<feature>.spec.ts` gegen eine Demo unter `examples/`. Demos in Light und Dark prüfen.
- API-Änderungen (Optionen, Events, Plugins, Attribute, Tokens, Verhalten) ziehen `llms-full.txt` und `skills/flowit/` (inkl. `reference/recipes.md` und `examples/agent-recipes/`) im selben PR nach; `src/llms.test.ts` erzwingt das für Plugins, Events und Web-Component-Attribute, den Rest prüft das Review.
- Vor dem PR: `npm run check` und `npm run e2e` grün. Commit-Messages enden mit der Co-Authored-By-Zeile.
- App unter `web/`: Die Regeln der Bibliothek (eine Runtime-Abhängigkeit, kein `innerHTML`, Größenbudget) gelten für `src/`, nicht für `web/`. Dort gilt: Dokument nur über die Flow-API ändern (FL-97), Flowit-Aussehen nur über `web/app/src/flowit-theme.css` (`--tblr-*`-Brücke), erzeugten Code (`gen/`, `routeTree.gen.ts`) nie von Hand ändern. API-Änderungen in `proto/` ziehen Go-Server, `npm run gen` und `docs/plan-etappe7.md` im selben PR nach.
- Semantik oder Laufprotokoll der Engine ändern (FL-83): `tests/engine-cases/README.md`, mindestens ein Fall in `tests/engine-cases/`, JS-Engine (`src/engine/`) und Go-Engine (`go/engine/`) im selben PR.
