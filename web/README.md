# Flowit-App (`web/`)

npm-Workspace mit dem React-Adapter (`react/`, `@mind-vm/flowit-react`) und der App (`app/`): Vite, React,
TanStack Router, Tailwind v4, shadcn/ui, Connect RPC zum Go-Server `go/server`.

```sh
(cd .. && npm ci && npm run build)        # Bibliothek bauen: die App nutzt dist/
npm ci
(cd .. && go run ./go/server/cmd/flowit-server)   # API auf 127.0.0.1:8788
npm run dev                               # http://localhost:5318
npm run check                             # Codegen aktuell, buf lint, tsc, Vitest, Build
(cd app && npm run e2e)                   # Playwright, startet Server und Vite selbst
```

Aufbau, Entscheidungen (FL-97..FL-102) und nächste Schritte: [`../docs/plan-etappe7.md`](../docs/plan-etappe7.md).

## Adapter auf einen Blick

- `<Flowit options onReady>`, `<FlowitProvider>`, `useFlow()`; lesen per Event: `useFlowState`, `useSelection`,
  `useHistoryState`, `useRunnerState`, `useFlowEvent`, `useViewport` (Etappe 8).
- `reactNodeType(Component, { handles, className, dragHandle, exportSVG })`: Inhalt eines Nodes als Portal. In der
  Komponente: `useNodeId()`, `useNodeData()`, `useNodeStatus()` (Plugin `status`), `useNodeConnections(id?, { kind,
  handle })`; ohne `id` gilt der umgebende Node, außerhalb eines Nodes eine ID angeben.
- `reactEdgeLabel(Component, { exportSVG })` für `EdgeType.label` (FL-104): Inhalt am Labelpunkt als Portal, in der
  Komponente `useEdgeId()`; bedienbare Elemente brauchen die Klasse `flowit-edge-label-interactive`.
- Die App nutzt sie im Ablauf-Modus: Bedingung am Pfeil (`ConditionLabel`, Feld „Bedingung“ im Inspector), offene
  Zweige einer Entscheidung (`useNodeConnections`), „+“ an der Kante (`edgeActions`, `insertOnEdge`), Rahmen
  einklappen (`comment`), Zoomanzeige (`useViewport`); im Blueprint-Modus `status({ follow: true })`.
