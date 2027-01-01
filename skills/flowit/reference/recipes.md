# Flowit recipes

Every JS snippet here is the code of `examples/agent-recipes/index.html` and is tested by `tests/e2e/agent-recipes.spec.ts`
(except recipe (m): it needs a Go server and is tested by `tests/e2e/runner-go.spec.ts` against `examples/runner/go.html`).
All snippets assume `window.Flowit` (IIFE build, `flowit.css` loaded) and a container with a height. API details: `llms-full.txt`.

## (a) Workflow editor in a tabler-templ page with form submit and htmx

Go side (tabler-templ package `flowit`):

```go
mux.Handle("GET "+flowit.Prefix, flowit.Handler()) // serve the embedded files once
mux.HandleFunc("POST /save", func(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	doc, err := flowit.ParseForm(r, "flow") // reads the field, Parse + Validate (IDs, edges)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	// store doc; treat Node.Data as user input
	w.WriteHeader(http.StatusNoContent)
})
```

```templ
templ WorkflowPage(doc flowit.Doc) {
	<head> @assets.Head() @flowit.Library() </head>
	<body>
		<form hx-post="/save" hx-trigger="change" hx-swap="none" method="post" action="/save">
			@flowit.Editor(flowit.Props{ Name: "flow", Doc: doc, Plugins: flowit.Standard, Height: "480px", FitView: true, Label: "Workflow" })
			<button class="btn btn-primary mt-2">Save</button>
		</form>
	</body>
}
```

`hx-trigger="change"` fires after every final change (not during a drag) and needs no eval filter; the hidden field `flow` is already current.
Without the Go package it is the same page in plain HTML, plus JS that reads the field:

```html
<form id="a-form" hx-post="/save" hx-trigger="change" hx-swap="none">
  <flowit-editor name="flow" fit-view height="300px" aria-label="Workflow" plugins="controls history clipboard context-menu">
    <script type="application/json">
      {
        "version": 1,
        "nodes": [
          { "id": "a", "type": "default", "position": { "x": 0, "y": 40 }, "data": { "label": "Start" } },
          { "id": "b", "type": "default", "position": { "x": 260, "y": 40 }, "data": { "label": "Review" } }
        ],
        "edges": [{ "id": "e1", "source": "a", "sourceHandle": "out", "target": "b", "targetHandle": "in" }]
      }
    </script>
  </flowit-editor>
  <button type="submit" class="btn btn-primary mt-2">Save</button>
  <span id="a-state" class="text-secondary ms-2" aria-live="polite"></span>
</form>
```

```js
// (a) Web component in a form. The hidden field "flow" always holds the current FlowJSON.
// `change` bubbles to the form after every final change (not during a drag), so htmx needs no filter:
//   <form hx-post="/save" hx-trigger="change" hx-swap="none">
const form = document.getElementById('a-form');
const state = document.getElementById('a-state');
const editor = form.querySelector('flowit-editor');
form.addEventListener('change', () => {
  state.textContent = `${JSON.parse(new FormData(form).get('flow')).nodes.length} nodes, unsaved`;
});
form.addEventListener('submit', (e) => {
  e.preventDefault(); // here instead of a real POST; the server parses the same field (Go: flowit.ParseForm)
  const doc = JSON.parse(new FormData(form).get('flow'));
  const { ok, errors } = Flowit.validate(doc);
  state.textContent = ok ? 'saved' : `invalid: ${errors[0].message}`;
});
editor.addEventListener('flowit:error', (e) => console.warn(e.detail.message));
```

## (b) Blueprint editor with pin types and palette

Drag a pin into empty space or press Space to open the palette; Enter creates and connects the node (one undo step).

```js
// (b) Blueprint editor: exec pins, typed data pins, a palette for "drag a pin into empty space" / Space.
const { createFlow, plugins } = Flowit;
const { blueprint, definePinType } = plugins.blueprint;
const pinTypes = [
  definePinType({ id: 'exec', label: 'Execution' }),
  definePinType({ id: 'boolean', label: 'Boolean', shape: 'diamond' }),
  definePinType({ id: 'number', label: 'Number', accepts: ['boolean'] }), // number inputs accept boolean sources
  definePinType({ id: 'string', label: 'Text', accepts: ['number', 'boolean'] }),
];
const inp = (id, dataType, label = '') => ({ id, kind: 'target', side: 'left', dataType, label });
const out = (id, dataType, label = '') => ({ id, kind: 'source', side: 'right', dataType, label });
const palette = [
  { id: 'print', title: 'Print', category: 'Output', keywords: ['log'],
    data: { title: 'Print', color: 'green', pins: [inp('exec', 'exec'), inp('text', 'string', 'Text'), out('then', 'exec')],
      fields: [{ pin: 'text', kind: 'text' }] } },
  { id: 'branch', title: 'Branch', category: 'Flow', keywords: ['if'],
    data: { title: 'Branch', color: 'orange', pins: [inp('exec', 'exec'), inp('cond', 'boolean', 'Condition'), out('true', 'exec', 'True'), out('false', 'exec', 'False')] } },
];
const flow = createFlow(document.getElementById('r-b'), {
  plugins: [blueprint({ pinTypes, palette }), plugins.controls.controls(), plugins.history.history()],
  replaceOnMax: true, // dropping on an occupied data input replaces the old edge
  fitView: true,
  nodes: [
    { id: 'start', type: 'blueprint', position: { x: 0, y: 0 },
      data: { title: 'On start', color: 'blue', pins: [out('then', 'exec'), out('msg', 'string', 'Message')] } },
    { id: 'print', type: 'blueprint', position: { x: 300, y: 0 },
      data: { title: 'Print', color: 'green', pins: [inp('exec', 'exec'), inp('text', 'string', 'Text'), out('then', 'exec')],
        fields: [{ pin: 'text', kind: 'text' }], values: { text: 'hello' } } },
  ],
  edges: [{ id: 'e1', source: 'start', sourceHandle: 'then', target: 'print', targetHandle: 'exec' }],
});
flow.on('connectreject', ({ reason, code }) => console.info('rejected', code, reason));
```

## (c) Graph from data with the builder, validate and layout

```js
// (c) Graph from data: builder (no editor, no DOM) -> validate -> load -> arrange later.
const { graph, validate, createFlow, plugins } = Flowit;
const steps = [['fetch', 'Fetch'], ['parse', 'Parse'], ['store', 'Store'], ['notify', 'Notify']];
const links = [['fetch', 'parse'], ['parse', 'store'], ['parse', 'notify']];
const g = graph({ direction: 'LR' });
for (const [id, label] of steps) g.node(id, { label }); // no position: toJSON() lays the nodes out
for (const [from, to] of links) g.edge(from, to); // handles default to out -> in
const doc = g.toJSON();
const result = validate(doc, { nodeTypes: { default: {} } });
if (!result.ok) throw new Error(result.errors.map((e) => `${e.path}: ${e.code}`).join('\n'));
const flow = createFlow(document.getElementById('r-c'), {
  nodes: doc.nodes, edges: doc.edges, fitView: true,
  plugins: [plugins.layout.layout({ direction: 'LR' }), plugins.controls.controls({ showLayout: true })],
});
// Re-arrange after the user (or code) moved or added nodes: one undo step.
document.getElementById('c-layout').addEventListener('click', () => flow.layout({ fitView: true }));
```

Only generating (server or test, no DOM): `const doc = graph().node(...).edge(...).toJSON(); validate(doc)`. For blueprint documents pass `validate(doc, { pinTypes })`.

## (d) Show run status (status plugin, SSE)

The server sends one event per node change, for example `event: node` with `data: {"id":"b","status":"running","progress":0.4}`.

```js
// (d) Run status: map each event of a stream onto the status plugin. Status is runtime state, not FlowJSON.
const { createFlow, graph, plugins } = Flowit;
const doc = graph().node('a', { label: 'Fetch' }).node('b', { label: 'Parse' }).node('c', { label: 'Load' })
  .edge('a', 'b').edge('b', 'c').toJSON();
const flow = createFlow(document.getElementById('r-d'), {
  nodes: doc.nodes, edges: doc.edges, fitView: true,
  plugins: [plugins.status.status({ edgesFollowNodes: true })],
});
// evt = { id, status: 'queued'|'running'|'done'|'warning'|'error'|'skipped'|'idle', progress?, message?, badge? }
const applyRunEvent = (evt) =>
  flow.setNodeStatus(evt.id, evt.status, { progress: evt.progress, message: evt.message, badge: evt.badge });
// Real page:
//   const es = new EventSource(`/runs/${runId}/events`);
//   es.addEventListener('node', (m) => applyRunEvent(JSON.parse(m.data)));
//   es.addEventListener('end', () => es.close());
const replay = [
  { id: 'a', status: 'running', progress: 0.5 }, { id: 'a', status: 'done', badge: '1.2 s' },
  { id: 'b', status: 'running' }, { id: 'b', status: 'error', message: 'Row 42: expected a number' },
  { id: 'c', status: 'skipped' },
];
document.getElementById('d-start').addEventListener('click', () => {
  flow.clearStatus();
  replay.forEach((evt, i) => setTimeout(() => applyRunEvent(evt), i * 150));
});
```

Without a stream (htmx polling): answer with JSON and call `flow.setStatuses({ a: 'done', b: { status: 'error', message: '...' } }, { 'a-b': 'done' })`.
Show validation errors the same way: `flow.showValidation(Flowit.validate(doc), doc)`.

## (e) Custom node type

DOM API only, Tabler classes, handles declared in the type, state in `node.data`. `.nodrag` keeps typing in the input from dragging the node.
Style the `recipe-task` class in your own stylesheet (`.recipe-task { min-width: 11rem; }`).

```js
// (e) Custom node type: DOM API only (h), Tabler classes, handles, data kept in node.data.
const { createFlow, h } = Flowit;
const nodeTypes = {
  task: {
    className: 'recipe-task',
    handles: [
      { id: 'in', kind: 'target', side: 'left' },
      { id: 'out', kind: 'source', side: 'right' },
    ],
    render(node, el, ctx) {
      const badge = h('span', { class: 'badge bg-blue-lt mb-1' }, String(node.data.owner ?? 'unassigned'));
      const input = h('input', { class: 'form-control form-control-sm nodrag', type: 'text', 'aria-label': 'Task title' });
      input.value = String(node.data.title ?? '');
      input.addEventListener('input', () => ctx.setData({ title: input.value }));
      el.append(h('div', { class: 'p-2' }, badge, input));
    },
    update(node, el) {
      // Called on every data change, including the ones typed into this input: never reset what matches.
      const input = el.querySelector('input');
      const title = String(node.data.title ?? '');
      if (input.value !== title) input.value = title;
      el.querySelector('.badge').textContent = String(node.data.owner ?? 'unassigned');
    },
  },
};
const flow = createFlow(document.getElementById('r-e'), {
  nodeTypes, fitView: true,
  nodes: [
    { id: 't1', type: 'task', position: { x: 0, y: 0 }, data: { title: 'Write spec', owner: 'Ada' } },
    { id: 't2', type: 'task', position: { x: 300, y: 40 }, data: { title: 'Build it' } },
  ],
  edges: [{ id: 'e1', source: 't1', sourceHandle: 'out', target: 't2', targetHandle: 'in' }],
});
```

## (f) Custom plugin

Style `.recipe-counter` in your own stylesheet (`position: absolute; top: .75rem; left: .75rem`).

```js
// (f) Custom plugin: { name, install(flow, ctx) } returning a cleanup function.
const { createFlow, h } = Flowit;
const counter = () => ({
  name: 'counter',
  install(flow, ctx) {
    const badge = h('div', { class: 'recipe-counter badge bg-blue-lt nodrag nopan' });
    const show = () => (badge.textContent = `${flow.getNodes().length} nodes`);
    ctx.layers.ui.append(badge); // .flowit-ui is not transformed by pan/zoom
    const off = flow.on('changes', ({ transient }) => !transient && show());
    const offReady = flow.on('ready', show); // the start nodes of createFlow() are not a change
    const offKey = ctx.keymap.register('Mod+Shift+k', () => {
      ctx.announce(badge.textContent ?? ''); // screen reader live region
      return true; // handled
    });
    show();
    return () => { off(); offReady(); offKey(); badge.remove(); };
  },
});
const flow = createFlow(document.getElementById('r-f'), {
  plugins: [counter()], fitView: true,
  nodes: [
    { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'A' } },
    { id: 'b', type: 'default', position: { x: 240, y: 40 }, data: { label: 'B' } },
  ],
});
```

## (g) Right-angled edges that avoid nodes

Plugin `routing` (IIFE `Flowit.plugins.routing`, ESM `routing`). Install it before or together with the content; a later
`flow.use(routing())` also works and redraws existing edges. Dragging a node reroutes its own edges at once; other edges
that the moved node now blocks reroute after release. Details: `docs/routing.md`. Web component without JS:
`<flowit-editor plugins="routing" default-edge-type="orthogonal">` (options in `data-plugin-options`, e.g. `{"routing":{"radius":0}}`).

```js
// (g) Right-angled edges that avoid nodes: plugin routing registers the edge type 'orthogonal'.
const { createFlow, plugins } = Flowit;
const flow = createFlow(document.getElementById('r-g'), {
  defaultEdgeType: 'orthogonal', // or type: 'orthogonal' on single edges
  plugins: [plugins.routing.routing({ padding: 16, radius: 8 })], // radius: 0 = sharp corners
  fitView: true,
  nodes: [
    { id: 'in', type: 'default', position: { x: 0, y: 60 }, data: { label: 'Input' } },
    { id: 'mid', type: 'default', position: { x: 220, y: 50 }, data: { label: 'In the way' } },
    { id: 'out', type: 'default', position: { x: 440, y: 60 }, data: { label: 'Output' } },
  ],
  edges: [{ id: 'e1', source: 'in', sourceHandle: 'out', target: 'out', targetHandle: 'in', label: 'around' }],
});
```

## (h) Edge umhängen (reconnect)

Click an edge: grips appear at both ends. Drag a grip onto another handle to move that end; the edge keeps its ID,
`data` and status, and undo is one step. Keyboard: select the edge, `R` grabs the target end (`Shift+R` the source end),
arrow keys pick a handle, Enter confirms, Escape cancels. `reconnectable: false` locks an edge; `edgesReconnectable: false`
turns the grips off. In Blueprint mode `reconnectToEmpty: 'palette'` opens the search menu on drop in empty space.
The page has a `<code id="h-log">` for the last result.

```js
// (h) Edge umhängen (reconnect): users drag the grips of a selected edge; the edge keeps its ID.
const { createFlow, plugins } = Flowit;
const flow = createFlow(document.getElementById('r-h'), {
  plugins: [plugins.history.history()], fitView: true,
  reconnectToEmpty: 'cancel', // dropped in empty space: 'cancel' keeps the edge, 'delete' removes it
  nodes: [
    { id: 'src', type: 'default', position: { x: 0, y: 60 }, data: { label: 'Source' } },
    { id: 'a', type: 'default', position: { x: 280, y: 0 }, data: { label: 'Step A' } },
    { id: 'b', type: 'default', position: { x: 560, y: 60 }, data: { label: 'Step B' } },
  ],
  edges: [
    { id: 'e1', source: 'src', sourceHandle: 'out', target: 'a', targetHandle: 'in', data: { weight: 2 } },
    { id: 'fixed', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in', reconnectable: false },
  ],
});
// One `edge.update` per move (ID, data and undo step stay); persist via `changes` as usual.
flow.on('reconnectend', ({ edge, result }) => {
  document.getElementById('h-log').textContent = `${edge.id}: ${result} -> ${edge.target}`;
});
// The same move from code: flow.updateEdge('e1', { target: 'b', targetHandle: 'in' });
```

## (i) Download the flow as PNG (export plugin)

A real vector SVG of the flow, rasterized to PNG: works with culling (all nodes, not only the visible ones), in the current
or a fixed theme, and the canvas stays untainted. `flow.download('flow.svg')` saves the SVG instead. Web component:
token `export` in `plugins="..."`, then the same methods on the element (`el.download('flow.png')`, `el.toSVG()`).

```js
// (i) Export: download the flow as PNG (or SVG), choose area, theme and scale.
const { createFlow, plugins } = Flowit;
const flow = createFlow(document.getElementById('r-i'), {
  plugins: [plugins.export.exporter({ padding: 24 })], fitView: true,
  nodes: [
    { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'Request' } },
    { id: 'b', type: 'default', position: { x: 260, y: 60 }, data: { label: 'Approve' } },
  ],
  edges: [{ id: 'ab', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in', markerEnd: 'arrow-closed' }],
});
document.getElementById('i-png').addEventListener('click', () =>
  flow.download('flow.png', { scale: 2, theme: 'light' }), // area: 'selection' exports only the selected nodes
);
// As a Blob (upload, preview): const blob = await flow.toPNG({ pixelRatio: window.devicePixelRatio });
// As markup for a report: const svgText = flow.toSVGString({ background: false });
```

## (j) Subflows with breadcrumb (subflows plugin)

A `subflow` node points to another document (`data.flowId`). Double-click, Enter or the ↗ button opens it in the same
editor; the breadcrumb (top left) or Alt+ArrowUp goes back. The host loads (`resolve`) and stores (`save`) each level;
`save` runs before every switch. `subflow-input`/`subflow-output` nodes inside become the pins of the subflow node.
The page has a `<code id="j-log">` with the current path.

```js
// (j) Subflows: a node opens another document in the same editor; breadcrumb leads back.
const { createFlow, plugins } = Flowit;
const docs = { // host storage: one FlowJSON per flowId (in a real app: fetch/PUT)
  check: { version: 1, viewport: { x: 0, y: 0, zoom: 1 }, edges: [
    { id: 'c1', source: 'in', sourceHandle: 'out', target: 'test', targetHandle: 'in' },
    { id: 'c2', source: 'test', sourceHandle: 'out', target: 'out', targetHandle: 'in' },
  ], nodes: [
    { id: 'in', type: 'subflow-input', position: { x: 0, y: 0 }, data: { label: 'Order' } },
    { id: 'test', type: 'default', position: { x: 220, y: 0 }, data: { label: 'Test stock' } },
    { id: 'out', type: 'subflow-output', position: { x: 440, y: 0 }, data: { label: 'Approved' } },
  ] },
};
const hist = plugins.history.history();
const sf = plugins.subflows.subflows({
  resolve: (flowId) => structuredClone(docs[flowId]), // may return a Promise
  save: (flowId, json) => { docs[flowId] = json; },   // throw to stay on the level
  history: hist, // undo per level
});
const flow = createFlow(document.getElementById('r-j'), {
  plugins: [hist, sf], fitView: true,
  nodes: [
    { id: 'shop', type: 'default', position: { x: 0, y: 0 }, data: { label: 'Shop' } },
    { id: 'chk', type: 'subflow', position: { x: 240, y: 0 }, data: { flowId: 'check', label: 'Check order' } },
  ],
});
// Pins come from subflow-input/-output nodes: fill them now, then connect to pin 'in' (= input node ID).
sf.refresh().then(() => flow.addEdges({ id: 'e1', source: 'shop', sourceHandle: 'out', target: 'chk', targetHandle: 'in' }));
flow.on('subflowenter', ({ path }) => { document.getElementById('j-log').textContent = path.join(' / '); });
flow.on('subflowleave', ({ path }) => { document.getElementById('j-log').textContent = path.join(' / '); });
```

## (k) Run the flow on an engine (runner plugin)

The JS reference engine runs in the page (transport `local`); a server engine (for example Go) speaks the same run
protocol over SSE or WebSocket. The runner writes node and edge status into the `status` plugin and locks editing while
it runs. Each node names its behavior in `data.op`.

```js
// (k) Runner: execute the flow with the JS reference engine, show status, read the outputs.
const { createFlow, plugins } = Flowit;
const engine = plugins.engine.createEngine({
  nodeTypes: {
    const: (inputs) => ({ out: Number(inputs.value) }),           // inputs: data.values, run inputs, edge values
    add: (inputs) => ({ out: Number(inputs.a) + Number(inputs.b) }),
    clamp: (inputs, ctx) => {                                      // ctx: node, runId, signal, progress, message, log, warn
      const v = Number(inputs.value);
      if (v > 100) ctx.warn('capped at 100');                      // node ends 'warning' (message shown), run still ok
      return { out: Math.min(v, 100) };
    },
  },
});
const run = plugins.runner.runner({ engine, lockWhileRunning: true, outputBadge: true });
const op = (id, x, y, label, op, values) => ({ id, type: 'default', position: { x, y }, data: { label, op, values } });
const flow = createFlow(document.getElementById('r-k'), {
  plugins: [plugins.status.status(), run], fitView: true,
  nodes: [op('x', 0, 0, 'x = 2', 'const', { value: 2 }), op('y', 0, 120, 'y = 3', 'const', { value: 3 }), op('sum', 260, 60, 'x + y', 'add')],
  edges: [
    { id: 'x-sum', source: 'x', sourceHandle: 'out', target: 'sum', targetHandle: 'a' },
    { id: 'y-sum', source: 'y', sourceHandle: 'out', target: 'sum', targetHandle: 'b' },
  ],
});
document.getElementById('k-run').addEventListener('click', async () => {
  const result = await run.run({ x: { value: 5 } });   // run inputs override data.values
  document.getElementById('k-log').textContent = result.ok ? `sum = ${result.outputs.sum.out}` : result.error;
});
// Loops (Blueprint, controlflow): built-in node types, no entry in nodeTypes. Pins in data.pins as for any exec node:
// { op: 'loop.for-each', pins: [exec in 'exec', data in 'items' (array), exec out 'body', exec out 'done', data out 'item', data out 'index'] }
// { op: 'loop.while',    pins: [exec in 'exec', data in 'cond', exec out 'body', exec out 'done'] }  // cond pulled again before every pass
// Limit: createEngine({ nodeTypes, maxIterations: 1000 }) (default 10000) -> loop node 'error' with message 'max iterations'.
// Subflows (type 'subflow', data.flowId): createEngine({ nodeTypes, resolve: (flowId) => docs[flowId] }) runs them as their own level
// (subflow-input/-output ports map the pins; inner messages carry path: [subflowNodeId, ...]; errors 'subflow: <ids>', 'cycle',
// 'max depth' (maxDepth, default 16), 'missing flowId', 'resolve: <msg>'). With the runner pass it there instead:
// runner({ engine, resolve: (flowId) => docs[flowId] }) or resolve: true (= resolve of the subflows plugin). The runner keeps status
// per level and shows the level open in the editor (double-click a subflow node during or after the run); result.outputs = start level
// only, run.outputsAt(['s']) = inside subflow node s. Server transports get the subflows as req.flow.flows. Without resolve, nodeTypes.subflow runs.
// Server engine instead: plugins.runner.runner({ transport: 'sse', url: (req) => `/runs/start?flow=${encodeURIComponent(JSON.stringify(req.flow))}` })
// Each SSE `data:` line is one RunMessage, e.g. {"type":"node.status","runId":"r1","id":"sum","status":"running"}.
```

Default nodes have the handles `out` and `in`; the edges above use `a` and `b` because the engine reads values by target
handle. For Blueprint nodes the pin IDs are the handles, exec pins set the order (docs/runner.md). Inside a subflow the
`subflow-input`/`subflow-output` pins need no `kind` (input = outputs only, output = inputs only); the engine knows the rule.

## (l) Web component with subflows and a run (tokens `subflows`, `runner`)

No `createFlow`: the page keeps the markup of recipe (a); only the functions (load and save a subflow, engine node types)
are set as properties of the element. `runner` brings `status` and, for transport `local`, the reference engine along
(with `flowit.core.iife.js` they are loaded on demand). `value` and the hidden field always hold the root document.

```html
<flowit-editor id="r-l" name="flow" fit-view height="300px" aria-label="Order flow" plugins="controls history subflows runner">
  <script type="application/json">
    {
      "version": 1,
      "nodes": [
        { "id": "qty", "type": "default", "position": { "x": 0, "y": 40 }, "data": { "label": "Quantity", "op": "qty" } },
        { "id": "total", "type": "default", "position": { "x": 260, "y": 40 }, "data": { "label": "Total", "op": "price" } },
        { "id": "ship", "type": "subflow", "position": { "x": 260, "y": 160 }, "data": { "flowId": "shipping", "label": "Shipping" } }
      ],
      "edges": [{ "id": "e1", "source": "qty", "sourceHandle": "out", "target": "total", "targetHandle": "in" }]
    }
  </script>
  <script type="application/json" data-plugin-options>{ "runner": { "lockWhileRunning": true, "outputBadge": true } }</script>
</flowit-editor>
<button id="l-run" type="button" class="btn btn-primary">Run order</button>
<button id="l-open" type="button" class="btn">Open shipping</button>
<code id="l-log">–</code>
```

```js
// (l) Web component with subflows and a run: functions go through element properties, everything else is markup.
const ed = document.getElementById('r-l');
const flows = { shipping: { version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } } };
ed.subflowResolver = {
  resolve: (flowId) => structuredClone(flows[flowId]), // or fetch(`/flows/${flowId}`).then((r) => r.json())
  save: (flowId, json) => { if (flowId !== 'root') flows[flowId] = json; }, // the root goes with the form field
};
ed.engineNodeTypes = { qty: () => 3, price: (inputs) => inputs.in * 9.5, subflow: () => ({}) }; // name = data.op, else node type
ed.addEventListener('flowit:subflowenter', () => { document.getElementById('l-log').textContent = ed.subflowPath().join(' / '); });
ed.addEventListener('flowit:subflowleave', () => { document.getElementById('l-log').textContent = ed.subflowPath().join(' / '); });
ed.addEventListener('flowit:subflowerror', (e) => console.warn(e.detail.code, e.detail.flowId));
ed.addEventListener('flowit:runstatechange', (e) => { document.getElementById('l-log').textContent = e.detail.state; });
document.getElementById('l-run').addEventListener('click', async () => {
  const r = await ed.run();
  document.getElementById('l-log').textContent = r.ok ? `total = ${r.outputs.total.out}` : r.error;
});
document.getElementById('l-open').addEventListener('click', () => ed.enterSubflow('shipping'));
```

A server engine instead, pure JSON in `data-plugin-options` (then `engine` is not loaded; Go server: recipe (m)):
`{ "runner": { "transport": "sse", "url": "/runs/stream", "startUrl": "/runs/", "controlUrl": "/runs/{runId}/{cmd}" } }`.
`controlUrl` sends stop, step and resume as `POST /runs/<runId>/<cmd>`, so no JavaScript function is needed. A Blueprint palette for `reconnect-to-empty="palette"` goes under `blueprint.palette` in the same script.
To run the subflow itself (its `subflow-input`/`subflow-output` ports and nodes) instead of the stub `subflow: () => ({})`, add
`"resolve": true` under `runner`: the engine loads it through `subflowResolver.resolve`, the runner shows each level's status
when you open it, and `r.outputs` (also `ed.runOutputs`) keeps only the root level; inner levels via
`ed.outputsAt(['<subflow node id>'])` (path of subflow node ids, like `path` in run messages).

## (m) Runner against a Go server over SSE (Go engine)

The production engine runs on the server: module `github.com/mind-vm/flowit/go/engine` (stdlib only) with the SSE
transport in `…/go/engine/sse`. Node types are Go functions keyed by `data.op`; the page uses the `runner` plugin with
transport `sse`. The runner assigns the run ID itself, so stop and single step work before `run.start`; `startUrl` creates
the run by POST, so large flows do not have to fit into a URL; `controlUrl` sends stop/step/resume as POST (placeholders
`{runId}`, `{cmd}`, URL-encoded). All options are plain strings, so the same config works as JSON in `<flowit-editor>`. Guide: docs/go-engine.md.

```go
// main.go: go get github.com/mind-vm/flowit/go/engine@v0.3.0
package main

import (
	"log"
	"net/http"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/sse"
)

func main() {
	e := engine.New(engine.NodeTypes{
		"const": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["value"]}, nil
		},
		"add": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			a, _ := in["a"].(float64)
			b, _ := in["b"].(float64)
			return engine.Values{"out": a + b}, nil
		},
	})
	mux := http.NewServeMux()
	// POST /runs/ (create), GET /runs/stream?runId=… (stream), POST /runs/{runId}/{stop|step|resume} (control)
	mux.Handle("/runs/", http.StripPrefix("/runs", sse.New(e, sse.Options{})))
	mux.Handle("/", http.FileServer(http.Dir("public"))) // index.html below, flowit.iife.js, flowit.css
	log.Fatal(http.ListenAndServe("127.0.0.1:8080", mux))
}
```

```html
<!-- public/index.html, same origin as the server (no CORS needed) -->
<link rel="stylesheet" href="/flowit.css" />
<div id="canvas"></div>
<button id="run" type="button" class="btn btn-primary">Run</button>
<button id="step" type="button" class="btn">Step</button>
<code id="log">–</code>
<script src="/flowit.iife.js"></script>
<script>
  const { createFlow, plugins } = Flowit;
  document.getElementById('canvas').style.setProperty('height', '400px');
  const run = plugins.runner.runner({
    transport: 'sse',
    startUrl: '/runs/',      // POST { runId, flow, inputs, step } as JSON
    url: '/runs/stream',     // the runner appends ?runId=…
    controlUrl: '/runs/{runId}/{cmd}', // POST /runs/<runId>/stop|step|resume
    lockWhileRunning: true,
    outputBadge: true,
  });
  const op = (id, x, y, label, op, values) => ({ id, type: 'default', position: { x, y }, data: { label, op, values } });
  createFlow(document.getElementById('canvas'), {
    plugins: [plugins.status.status(), run], fitView: true,
    nodes: [op('x', 0, 0, 'x = 2', 'const', { value: 2 }), op('y', 0, 120, 'y = 3', 'const', { value: 3 }), op('sum', 260, 60, 'x + y', 'add')],
    edges: [
      { id: 'x-sum', source: 'x', sourceHandle: 'out', target: 'sum', targetHandle: 'a' },
      { id: 'y-sum', source: 'y', sourceHandle: 'out', target: 'sum', targetHandle: 'b' },
    ],
  });
  const show = (r) => { document.getElementById('log').textContent = r.ok ? `sum = ${r.outputs.sum.out}` : r.error; };
  document.getElementById('run').addEventListener('click', () => run.run().then(show));
  document.getElementById('step').addEventListener('click', () => run.step().then(show));
</script>
```

Without `startUrl` the URL must carry the flow itself: `url: (req) => '/runs/stream?' + new URLSearchParams({ flow:
JSON.stringify(req.flow), inputs: JSON.stringify(req.inputs), step: req.step ? '1' : '0' })` (small flows only).
WebSocket instead: module `github.com/mind-vm/flowit/go/engine/ws`, `mux.Handle("GET /ws", ws.New(e, ws.Options{}))` and
`runner({ transport: 'websocket', url: 'ws://127.0.0.1:8080/ws' })` (no `controlUrl` needed). A failed control POST ends the run
(`stopped` for stop, else `control failed: HTTP <status>`); a custom `control(cmd, runId)` function (own headers, token)
takes precedence over `controlUrl`. On another origin: CORS for
`GET`, `POST` with `Content-Type: application/json` and the control routes. A ready server with the demo node types:
`go install github.com/mind-vm/flowit/go/engine/ws/cmd/flowit-run@v0.3.0`.

## (n) Read-only workflow view with editable values and sections

A host shows a flow it does not let users restructure, but lets them change some values (thresholds, deadlines). The
structure is locked by `readonly`; `valuesInReadonly` keeps exactly the fields without `readonly` editable; the
document may come without positions, so `layout({ allowReadonly: true })` arranges it from code. Sections are
`comment` frames; each node names its frame in `parentId` (positions alone cannot say it when all are `{0,0}`), and
`frameFlow: 'TB'` stacks the frames while the flow inside runs left to right. A field the host does not allow to change
gets `readonly` and the reason as `hint`. Pending changes are derived from `values` against `initial`.

```js
// (n) Read-only view whose values may change: structure locked, fields without `readonly` stay editable.
const { createFlow, plugins } = Flowit;
const { blueprint, definePinType } = plugins.blueprint;
const pinTypes = [definePinType({ id: 'exec' }), definePinType({ id: 'number', label: 'Number' }), definePinType({ id: 'string', label: 'Text' })];
const inp = (id, dataType, label = '') => ({ id, kind: 'target', side: 'left', dataType, label });
const out = (id, dataType, label = '') => ({ id, kind: 'source', side: 'right', dataType, label });
const flow = createFlow(document.getElementById('r-n'), {
  readonly: true, // no drag, connect, delete, palette, reroute
  plugins: [
    blueprint({ pinTypes, valuesInReadonly: true }), // fields without `readonly` stay editable
    plugins.comment.comment(), // sections as frames: members point to them with `parentId`
    // flow.layout() from code still arranges; frames stacked top to bottom (only exec edges order them), content left to right
    plugins.layout.layout({ direction: 'LR', frameFlow: 'TB', allowReadonly: true }),
    plugins.controls.controls({ showLock: false }), // the host decides, not a lock button
  ],
  nodes: [ // positions may all be {0,0}: the layout below arranges them, `parentId` says which frame a node is in
    { id: 'f-check', type: 'comment', position: { x: 0, y: 0 }, data: { title: 'Check', color: 'blue' } },
    { id: 'f-approve', type: 'comment', position: { x: 0, y: 0 }, data: { title: 'Approval', color: 'orange' } },
    { id: 'start', type: 'blueprint', position: { x: 0, y: 0 }, parentId: 'f-check',
      data: { title: 'Start', pins: [out('next', 'exec')] } },
    { id: 'limit', type: 'blueprint', position: { x: 0, y: 0 }, parentId: 'f-check',
      data: { title: 'LIMIT', color: 'green', pins: [inp('v', 'number', 'Value'), out('out', 'number')],
        fields: [{ pin: 'v', kind: 'number', initial: 10000 }], values: { v: 10000 } } },
    { id: 'approve', type: 'blueprint', position: { x: 0, y: 0 }, parentId: 'f-approve',
      data: { title: 'Approval', color: 'orange',
        pins: [inp('in', 'exec'), inp('amount', 'number', 'Amount'), inp('ttl', 'string', 'Deadline'), out('ok', 'exec', 'Approved')],
        fields: [{ pin: 'ttl', kind: 'text', initial: '2d', readonly: true, hint: 'Not editable: the deadline comes from the input.' }],
        values: { ttl: '2d' } } },
  ],
  edges: [
    { id: 'x1', source: 'start', sourceHandle: 'next', target: 'approve', targetHandle: 'in' },
    { id: 'd1', source: 'limit', sourceHandle: 'out', target: 'approve', targetHandle: 'amount' },
  ],
});
await flow.layout(); // without allowReadonly: changed 0 and a warning `readonly`
flow.fitView();
// Pending changes: derive them from values against initial (one node.update per keystroke, so never count events).
const val = (kind, v) => kind === 'number' ? (v === null || v === '' ? null : Number(v)) : kind === 'checkbox' ? v === true || v === 'true' : v === null ? '' : String(v);
const same = (kind, a, b) => { const x = val(kind, a), y = val(kind, b); return x === y || (Number.isNaN(x) && Number.isNaN(y)); };
const pending = () => flow.getNodes().flatMap((n) => (n.data.fields ?? [])
  .filter((f) => f.initial !== undefined && n.data.values?.[f.pin] !== undefined && !same(f.kind, n.data.values[f.pin], f.initial))
  .map((f) => `${n.data.title}: ${f.initial} -> ${n.data.values[f.pin]}`));
flow.on('changes', () => { document.getElementById('n-log').textContent = pending().join(', ') || 'none'; });
```

The changed field gets `is-changed`, the node `data-flowit-changed="<count>"`. In this mode a fork's exec output needs no
`maxConnections`: nothing can be connected. In an editable view a fork with one branch and `maxConnections: 1` would
have that branch replaced by a new connection (`replaceOnMax`).

## (o) Content on edges: condition, counter, insert button

```js
const { createFlow, edgePath } = Flowit;
const condLabel = {
  render(edge, el, ctx) {
    const pill = document.createElement('span');
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '+';
    add.setAttribute('aria-label', 'Insert step');
    add.className = 'flowit-edge-label-interactive'; // gets clicks, starts neither pan nor selection
    add.addEventListener('click', () => insertOn(ctx.flow, edge.id));
    el.append(pill, add);
    this.update(edge, el, ctx);
  },
  update(edge, el, ctx) {
    const [pill, add] = el.children;
    pill.textContent = edge.data?.cond ?? '';
    pill.hidden = !edge.data?.cond;
    add.hidden = ctx.readonly;
  },
  // optional, for the export plugin: drawn relative to the label point
  exportSVG: (edge, api) => api.text(0, 4, edge.data?.cond ?? '', { 'text-anchor': 'middle' }),
};
const flow = createFlow(document.getElementById('r-o'), {
  edgeTypes: { cond: { ...edgePath('smoothstep'), label: condLabel } },
  fitView: true,
  nodes: [
    { id: 'check', position: { x: 0, y: 0 }, data: { label: 'Complete?' } },
    { id: 'ok', position: { x: 300, y: 0 }, data: { label: 'Approve' } },
  ],
  edges: [{ id: 'e1', source: 'check', sourceHandle: 'out', target: 'ok', targetHandle: 'in', type: 'cond', data: { cond: 'yes' } }],
});
// Insert a node on an edge: move the end with updateEdge (keeps ID and data), then add the second edge.
const insertOn = (flow, id) => {
  const e = flow.getEdge(id);
  const step = `step${flow.getNodes().length}`;
  flow.addNodes([{ id: step, position: { x: 150, y: 120 }, data: { label: 'New step' } }]);
  flow.updateEdge(id, { target: step, targetHandle: 'in' });
  flow.addEdges([{ id: `${step}-out`, source: step, sourceHandle: 'out', target: e.target, targetHandle: e.targetHandle, type: 'cond' }]);
};
```

For a plain "+" button without your own label, use plugin `edgeActions()` and `flow.on('edgeinsert', ({ edge }) =>
flow.insertOnEdge(edge.id, node))` instead: it does the same as `insertOn` above in one undo step and picks handles by
`dataType`. Store what the label shows in `edge.data` (conditions, counts) and change it with `updateEdge`; `update` follows. Run
status arrives as class `is-status-<status>` on the label element (plugin `status`). Demo: `examples/edge-labels`.

## (p) Hide error paths in a viewer (hidden, ctx.visibility)

```js
const { createFlow } = Flowit;
const flow = createFlow(document.getElementById('r-p'), {
  fitView: true,
  nodes: [
    { id: 'check', position: { x: 0, y: 0 }, data: { label: 'Check' } },
    { id: 'pay', position: { x: 250, y: 0 }, data: { label: 'Pay' } },
    { id: 'retry', position: { x: 250, y: 120 }, data: { label: 'Retry' }, hidden: true }, // stays in the document
  ],
  edges: [
    { id: 'ok', source: 'check', sourceHandle: 'out', target: 'pay', targetHandle: 'in' },
    { id: 'err', source: 'check', sourceHandle: 'out', target: 'retry', targetHandle: 'in' }, // hidden with its end
  ],
  plugins: [
    // Temporary filter without a change (no undo, not in toJSON): one reason per filter.
    { name: 'filter', install(_flow, ctx) { window.recipes.pFilter = ctx.visibility; } },
  ],
});
const showErrors = (on) => flow.updateNode('retry', { hidden: !on }); // a change: undoable, saved
```

`hidden` is view only: the engines run hidden nodes, `layout()` still places them, and `toJSON` keeps the field. For a
filter that must not touch the document, call `ctx.visibility.hide('errors', ids)` and `ctx.visibility.show('errors')`
in a plugin. Demo: `examples/hidden`.

## (q) Collapsible stages in a workflow (comment frames, extent: 'parent')

```js
const { createFlow, plugins } = Flowit;
const frames = plugins.comment.comment(); // arrow in the frame header; collapsed state lives in data.collapsed
const flow = createFlow(document.getElementById('r-q'), {
  fitView: true,
  nodes: [
    { id: 'stage', type: 'comment', position: { x: 180, y: -40 }, width: 440, height: 140, zIndex: -1,
      data: { title: 'Review', color: 'blue', collapsed: true } }, // starts collapsed
    { id: 'in', position: { x: 0, y: 40 }, data: { label: 'Start' } },
    { id: 'check', position: { x: 200, y: 40 }, data: { label: 'Check' }, parentId: 'stage', extent: 'parent' },
    { id: 'ok', position: { x: 440, y: 40 }, data: { label: 'Approve' }, parentId: 'stage', extent: 'parent' },
    { id: 'pay', position: { x: 680, y: 40 }, data: { label: 'Pay' } },
  ],
  edges: [
    { id: 'e1', source: 'in', sourceHandle: 'out', target: 'check', targetHandle: 'in' }, // ends at the collapsed frame
    { id: 'e2', source: 'check', sourceHandle: 'out', target: 'ok', targetHandle: 'in' }, // inside: hidden while collapsed
    { id: 'e3', source: 'ok', sourceHandle: 'out', target: 'pay', targetHandle: 'in' },
  ],
  plugins: [frames, plugins.status.status()],
});
const toggleStage = () => frames.setCollapsed('stage'); // one undo step; frames.collapsedMembers('stage') lists the hidden ones
```

Members are the nodes with `parentId` on the frame (without any `parentId` in the document: the nodes fully inside the
frame when it collapses). Edges to outside nodes end at the collapsed frame; with plugin `status` the header sums up the
members' run state. `extent: 'parent'` keeps a member inside its frame while dragging. Do not hide members yourself
with `hidden` to collapse a frame: that changes the document per node and loses the edges to the frame. Demo:
`examples/frames`.

## (r) Network "who talks to whom" (floating edges, force layout, frames per member)

```js
const { createFlow, plugins } = Flowit;
const member = (id, name, agents) => [
  { id: `f-${id}`, type: 'comment', position: { x: 0, y: 0 }, zIndex: -1, data: { title: name } }, // one frame per member
  { id, position: { x: 0, y: 0 }, parentId: `f-${id}`, data: { label: name } },
  ...agents.map((a) => ({ id: `${id}-${a}`, position: { x: 0, y: 0 }, parentId: `f-${id}`, data: { label: `${a} agent` } })),
];
const talk = (id, source, target, label) => ({
  id, source, sourceHandle: 'out', target, targetHandle: 'in', markerEnd: 'arrow-closed', ...(label ? { label } : {}),
});
const flow = createFlow(document.getElementById('r-r'), {
  readonly: true, // a viewer: the app shows, agents act
  defaultEdgeType: 'floating', // border to border, handles ignored, parallel edges spread apart
  nodes: [...member('anna', 'Anna', ['planner']), ...member('ben', 'Ben', ['coder'])],
  edges: [
    talk('m1', 'anna-planner', 'ben-coder', 'asks'),
    talk('m2', 'ben-coder', 'anna-planner', 'answers'), // opposite direction: own lane, no overlap
    talk('m3', 'anna-planner', 'ben-coder', 'follow-up'),
    talk('m4', 'anna', 'anna-planner'),
  ],
  plugins: [
    plugins.floatingEdges.floatingEdges(), // registers the edge types floating and floating-curved
    plugins.comment.comment(),
    // force/circular come from the network-layout plugin (own file, only for networks)
    plugins.layout.layout({ algorithm: 'force', algorithms: plugins.networkLayout.networkLayout(), allowReadonly: true }),
  ],
});
// Positions come from the layout: members inside their frame first, then the frames as groups. One undo step.
const arrange = () => flow.layout({ fitView: { padding: 0.1 } }); // or { algorithm: 'circular' }
requestAnimationFrame(() => requestAnimationFrame(arrange)); // after the first measurement
// A new message arrives (from your server): add it, the edge finds its lane by itself.
const receive = (id, from, to, label) => flow.addEdges(talk(id, from, to, label));
```

Edges with `type: 'floating'` (or `'floating-curved'`, or `floatingEdge({ curvature, spread, gap })`) end at the node
borders, not at handles; all edges between the same pair, in both directions, get their own lane, a self-loop is drawn as
a loop. `layout({ algorithm: 'force' })` (deterministic, `network: { edgeLength, gap, seed }`) or `'circular'` arranges
networks; `'layered'` stays the default for flows. Do not compute positions yourself and do not offset parallel edges with
your own edge type. Demo: `examples/network`.

## (s) Live traffic on edges (edge-traffic, edge-width)

```js
const { createFlow, plugins } = Flowit;
const traffic = plugins.edgeTraffic.edgeTraffic(); // dots, events per second
const width = plugins.edgeWidth.edgeWidth(); // stroke width, px
const link = (id, source, target) => ({ id, source, sourceHandle: 'out', target, targetHandle: 'in' });
const flow = createFlow(document.getElementById('r-s'), {
  readonly: true,
  fitView: true,
  nodes: [
    { id: 'web', position: { x: 0, y: 0 }, data: { label: 'Web' } },
    { id: 'batch', position: { x: 0, y: 120 }, data: { label: 'Batch import' } },
    { id: 'api', position: { x: 320, y: 60 }, data: { label: 'API' } },
  ],
  edges: [link('web-api', 'web', 'api'), link('batch-api', 'batch', 'api')],
  plugins: [traffic, width],
});
// Call this for every measurement, e.g. { 'web-api': 3 } (events per second). Edges not named stand still.
const measured = (rates) => {
  traffic.setRates(rates, { replace: true });
  const px = Object.entries(rates).map(([id, rate]) => [id, 1.5 + 1.5 * Math.log2(1 + rate)]);
  width.setWidths(new Map(px), { replace: true });
};
measured({ 'web-api': 3 });
// A single event without a rate: one dot runs once over the edge.
const event = (id) => traffic.pulse(id);
```

Both plugins hold runtime state: no document change, no undo step. Rates do not expire; when the measurements stop, call
`measured({})` so nothing moves without data. With `prefers-reduced-motion` no dot is shown, so print the numbers as text as
well. Colors: `--flowit-traffic-color`, `--flowit-traffic-size`. Demo: `examples/traffic`.
