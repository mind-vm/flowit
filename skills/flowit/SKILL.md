---
name: flowit
description: Build node editors, graph editors, workflow editors and Blueprint-style visual scripting UIs with Flowit (mind-vm/flowit), a framework-free JS library that matches Tabler UI. Use when the task mentions node editor, graph editor, workflow editor, flow editor, blueprint, visual programming, drag nodes and connect edges, React Flow alternative, flowit, or the web component flowit-editor. Covers choosing the integration (Go/templ package, web component, ESM), FlowJSON, plugins, run status, custom nodes and the pre-handoff checklist.
---

# Flowit

Flowit draws nodes (HTML) and edges (SVG) with pan, zoom, drag, connect, selection, undo and JSON in/out.
Full API in one file: `llms-full.txt` in the repo root (https://raw.githubusercontent.com/mind-vm/flowit/main/llms-full.txt). Read it before writing code; this skill only decides and checks.
Copy-paste recipes: [reference/recipes.md](reference/recipes.md) (runnable page: `examples/agent-recipes/`).

## When to use it

- Use Flowit: users arrange boxes and connect them (workflows, pipelines, automations, dataflow, visual scripts, state machines), and the result is a JSON document.
- Do not use it: a static diagram (use Mermaid or SVG), a tree or org chart without editing, a chart or dashboard.

## Choose the integration (first match wins)

1. Go + templ + tabler-templ app: package `github.com/mind-vm/tabler-templ/flowit` (`flowit.Library()` in the head, `flowit.Editor(flowit.Props{...})`, `flowit.ParseForm(r, "flow")`). Needs JS only for custom node types.
2. Server-rendered page (any backend), form field or htmx, no custom nodes: web component `<flowit-editor name="flow" plugins="..."> <script type="application/json">…</script> </flowit-editor>`. Recipe (a). Right-angled edges: token `routing` + `default-edge-type="orthogonal"`; image export: token `export` + `el.download('flow.png')`. Subflows and runs: tokens `subflows`/`runner` with the element properties `subflowResolver` and `engineNodeTypes` (results per level: `el.runOutputs`, `el.outputsAt(path)`), recipe (l). Blueprint palette: `blueprint.palette` in `data-plugin-options`.
3. Custom node types, custom plugins, palette, run status from a stream, image export with custom node drawing, programmatic graph: `createFlow(el, options)` from the IIFE (`window.Flowit`) or ESM. Image export: recipe (i). Subflows: recipe (j). Running a flow on an engine: recipe (k); on a Go server: recipe (m). Read-only view with editable values: recipe (n). Recipes (b) to (n).
4. Only generate or check a document (no UI): `graph()` builder, `validate()`, schema. Recipe (c).

## Load it (pick one)

- Default: `<link rel="stylesheet" href="flowit.css">` + `<script defer src="flowit.iife.js">` (everything, ~58 kB gzip).
- Lean: `<script defer src="flowit.core.iife.js">`; the web component loads the plugins named in `plugins="..."` itself; in code `await Flowit.loadPlugins(['history'])`.
- ESM: `import '@mind-vm/flowit/css'; import { createFlow, controls } from '@mind-vm/flowit'` (private package: files come from a GitHub release or `npm run build`).
- Always from your own origin. Strict CSP: put the nonce on the core script tag (it is reused for plugin files); no `style=` strings, use the `height` attribute.

## Rules (decide, do not improvise)

- Document = FlowJSON `{ version: 1, nodes, edges, viewport? }`. Every edge names `sourceHandle` and `targetHandle` (default nodes: `out` -> `in`). Validate generated or foreign JSON with `validate(doc)` before `fromJSON`; schema: `schema/flowit.schema.json`.
- Generating a graph from data: use `graph()` (nodes without `position` are laid out). Do not hand-compute coordinates.
- Persisting: web component -> read the form field / listen to `change`. `createFlow` -> `flow.on('changes', ...)` and skip `transient` sets.
- Run state (queued/running/done/error) -> plugin `status`, never `node.data`. It is runtime state, not saved.
- Executing the flow (dataflow or Blueprint exec order, stop, single step) -> plugin `runner` with an engine: `createEngine({ nodeTypes })` from `Flowit.plugins.engine` (transport `local`) or a server engine over `sse`/`websocket` that speaks the run protocol (docs/runner.md). Needs `status`. Do not hand-write a run loop. Loops are built-in node types (`loop.for-each`, `loop.while`); subflow nodes run inside the engine with `runner({ engine, resolve })` (or `resolve: true` with plugin `subflows`; inner messages carry `path`, the runner shows each level's status, `outputs` = start level, `outputsAt(path)` for inner levels). Do not run a second engine inside a host node type. Recipe (k); web component: recipe (l).
- Where the engine runs: node types that need the server (database, files, secrets, long jobs, several users) -> Go engine `github.com/mind-vm/flowit/go/engine` with the `sse` handler (`…/go/engine/sse`, stdlib only) or `websocket` (`…/go/engine/ws`), runner `transport: 'sse'` with `startUrl` + `url` + `controlUrl: '/runs/{runId}/{cmd}'` (plain JSON, also for `<flowit-editor>`); recipe (m), docs/go-engine.md. Demo, prototype or pure browser math -> JS engine, transport `local`. Do not write your own server protocol: the runner assigns the run ID, the Go handlers already speak it.
- Image of the flow (download, report, preview) -> plugin `export`: `exporter()`, then `flow.toPNG()` / `flow.toSVG()` / `flow.download('flow.png')`. Never screenshot the DOM (`foreignObject`, html2canvas). Custom node types draw themselves with `exportSVG(node, api)`. Recipe (i).
- Moving an edge end (reconnect) -> `flow.updateEdge(id, { target, targetHandle })` (or `source`/`sourceHandle`), never remove + add: the edge keeps ID, `data` and status, undo is one step, invalid ends are rejected. Users do the same with the grips of a selected edge (built in; keyboard `R`/`Shift+R`); lock an edge with `reconnectable: false`, all edges with `edgesReconnectable: false`; drop in empty space per `reconnectToEmpty` (`'cancel'` default, `'delete'`, `'palette'` in Blueprint). Recipe (h).
- Blueprint (exec + typed data pins) -> plugin `blueprint({ pinTypes, palette })`; node type `blueprint`; edge handle IDs are pin IDs. An exec output with several branches (fork) in an editable editor -> `maxConnections` on that pin (at least the number of branches, at least 2); otherwise one new connection replaces all branches (`replaceOnMax`).
- Read-only view where only values may change -> `createFlow({ readonly: true })` + `blueprint({ valuesInReadonly: true })` + `controls({ showLock: false })`; arrange from code with `layout({ allowReadonly: true })`. Without `valuesInReadonly`, `readonly` locks the fields too. Sections: one `comment` frame each, members with `parentId` (needed when positions are all `{0,0}`), `layout({ direction: 'LR', frameFlow: 'TB' })` stacks the frames. Recipe (n).
- Values a host shows but only partly lets change (thresholds, deadlines) -> field `initial` (changed mark, count on the node), `readonly` + `hint` for a locked one; derive pending changes from `values` against `initial`, not from counting `changes` events (one per keystroke). Longer pin text -> `description`, not a long `label`.
- Nodes without a header (typical for pure nodes: operators `>`, `??`, `NOT`, constants; exec pins work the same) -> `data.compact: true` on the blueprint node (no header, big centered title, `color` on the border); pins and fields stay the same. Do not build a custom node type for that.
- Hide parts of a flow in a viewer (error paths, technical steps) -> `hidden: true` on the node (its edges go with it) or edge, toggled with `updateNode(id, { hidden })`; engines still run it. A temporary filter that must not touch the document or undo -> a plugin with `ctx.visibility.hide(reason, ids)` / `show(reason)`. Recipe (p). Do not remove nodes to hide them, and do not hide them with your own CSS (they would still count for fit view, selection and minimap).
- Stages or sub-processes that a viewer can fold away -> `comment` frames with members by `parentId`, `comment({ collapsible: true })` (default) and `data.collapsed: true` on the frame (or `setCollapsed(id)`); edges to outside nodes end at the folded frame and its header sums up the run state. Members that must stay inside their frame while dragging -> `extent: 'parent'`. Recipe (q).
- Viewer that must not be panned into empty space -> `createFlow({ translateExtent: 'content' })` (or `[[x0, y0], [x1, y1]]`; attribute `translate-extent`). Node with fields that should only move by its header -> `NodeType.dragHandle: '.my-head'` (instead of `nodrag` on every field).
- Long run in a viewer, the active step must stay in view -> `status({ follow: true })` (or `{ padding, zoom, duration }`); it stops when the user pans or zooms and resumes with the next `clearStatus()` (the `runner` calls it per run). Do not call `setViewport` from your own `statuschange` handler.
- Insert a step between two nodes (n8n/Zapier "+" on the edge) -> plugin `edgeActions()`, handle `edgeinsert` with `flow.insertOnEdge(edge.id, node)` (one undo step, the edge keeps its ID). In Blueprint mode the palette answers `edgeinsert` itself; do not call `insertOnEdge` there. Do not remove and re-add edges yourself.
- Content on an edge (condition "yes/no", run counter, a button "insert step") -> edge type with `label: { render, update }` on top of `edgePath('smoothstep')` (or another built-in), interactive elements with class `flowit-edge-label-interactive`. Recipe (o). Do not position your own overlay divs over edges: they do not follow pan, zoom, culling or LOD.
- Network "who talks to whom" (people/agents, requests and answers in both directions, many edges between the same nodes) -> plugin `floatingEdges()` + `defaultEdgeType: 'floating'` (or `'floating-curved'`, `floatingEdge({ curvature, spread })` from the same plugin): edges end at node borders, parallel edges get their own lane, self-loops are loops; arrange with `layout({ algorithm: 'force', algorithms: networkLayout() })` (or `'circular'`; `networkLayout` is plugin `network-layout`, without it you get warning `unknown-algorithm`), one `comment` frame per member with `parentId` (small frames are packed as a compact grid automatically; `network: { frameLayout: 'stack' }` for one column; `network: { gap: 24, frameGap: 72 }` keeps members tight and frames apart). Recipe (r). Do not use the layered layout or handle-bound edge types for networks, and do not offset parallel edges yourself.
- Live traffic between systems (requests per second, events, messages) -> plugin `edgeTraffic()`: `setRates({ edgeId: eventsPerSecond }, { replace: true })` on every measurement, `pulse(edgeId)` for a single event; volume as stroke width with plugin `edgeWidth()` (`setWidths`). Only measured traffic moves: set rates to 0 when data stops, and show the number as text too (no dots with reduced motion). Recipe (s). Do not use `animated: true` or `updateEdge` for this (document changes, undo steps) and do not animate your own circles.
- Right-angled edges that go around nodes -> plugin `routing()` and `defaultEdgeType: 'orthogonal'` (or `type: 'orthogonal'` per edge), recipe (g). Do not write your own obstacle-avoiding edge type; paths are runtime state, never store them in FlowJSON.
- Nested flows (a node that opens another flow) -> plugin `subflows({ resolve, save, history })`, node type `subflow` with `data.flowId`; inside, `subflow-input`/`subflow-output` nodes define the pins. Each level is its own FlowJSON stored by the host; do not embed child flows in `data` or build your own navigation with `fromJSON`. Recipe (j); web component recipe (l). Errors and cycles arrive as event `subflowerror`.
- Custom node: `nodeTypes` with `render`/`update`/`destroy`, DOM via `h()`; keep state in `node.data` through `ctx.setData`. Never `innerHTML` with data.
- Custom behavior: a plugin `{ name, install(flow, ctx) }` that returns a cleanup function; geometry via `ctx.culling`, not the DOM.
- App uses shadcn/ui: load `@mind-vm/flowit/themes/shadcn.css` after `flowit.css` (light and `.dark`); do not map the variables yourself.
- Styling: Tabler classes and `--flowit-*` tokens in your own CSS. No injected `<style>`, no hard-coded colors.
- More than ~1,000 nodes: keep culling (`'auto'`), add `lod()` and `minimap()`, set `estimatedNodeSize`.

## Checklist before handing in

- [ ] Container has a height (CSS or `height` attribute); the editor is visible.
- [ ] Scripts use `defer`, core before plugins, all from one build; `flowit.css` loaded after Tabler.
- [ ] CSP: no inline script, no `eval`, nonce on the core script; htmx without `hx-vals="js:..."`.
- [ ] `fitView` set; if the container is hidden or sized late (tab, offcanvas, modal, late CSS) call `flow.fitView()` after it is visible.
- [ ] Dark mode checked (`data-bs-theme="dark"` on `<html>`); no hard-coded colors.
- [ ] a11y: `aria-label` on `<flowit-editor>` or `ariaLabel` in `createFlow`; custom inputs inside nodes have labels; keyboard still works (Tab, arrows, Delete).
- [ ] Large graphs: culling not disabled, `lod()` + `minimap()`, `estimatedNodeSize` set; `NodeType.destroy` implemented.
- [ ] Saving ignores `transient` changes; generated JSON passes `validate`.
- [ ] Opened the page in a browser (or Playwright) with no console errors and the graph visible. Checking only that the build passes is not enough.
- [ ] Walked through the "Common mistakes" list in `llms-full.txt` (section 14).

## If something fails

- Nothing visible: container height, `fitView` on a hidden container, wrong script order, console error `flowit:error` (web component).
- Edge missing after `fromJSON`: bad handle ID or missing node; run `validate`, the console warns.
- `flow.layout` / `flow.setNodeStatus` / `flow.toPNG` undefined: plugin `layout` / `status` / `export` not installed.
- Subflow node without pins or its edges dropped on load: `data.pins` missing; call `sf.refresh()` after creating the flow (pins are cached in `data.pins`).
- `runner().run()` throws "needs the plugin status" or "needs `engine`": add `status()` to the plugins, pass `engine` for transport `local`.
- Edges with `type: 'orthogonal'` drawn as curves: plugin `routing` not installed (unknown types fall back to `bezier`).
- Node missing in `querySelector`: culled; use `flow.getNodes()` / `flow.ensureVisible(id)`.
